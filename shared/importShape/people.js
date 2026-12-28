// shared/importShape/people.js · who a row is: notes that carry a flag, person or organisation, one record per person.
//
// SPLIT-5: moved VERBATIM from shared/importShape.js, which stays as the index. Nothing in it changed.
import { normalizeName } from "./headers.js";
import { emailIdentity, matchNameKey, matchNamesCompatible, surelySamePerson } from "./cells.js";
import { findDonorIdHdr } from "./detect.js";

// ── BUILD-77 Part 1 — free-text safety markers ─────────────────────────────
// In a real export the state lives in the NOTES column, not a field:
// "DECEASED - notify family only", "Removed from mailing - do not contact",
// "d. Nov 2023", "DNS". Matching is CONSERVATIVE — a false positive costs
// the org one ask, a false negative costs them a relationship — and every
// match is surfaced on the import summary ("we flagged these") so a human
// confirms rather than discovers later. Deliberate non-match, pinned by the
// suite: "Do not include in vendor mailing" (a note about a VENDOR list,
// not the donor) must flag nothing.
export function detectNoteMarkers(text) {
  const t = String(text || "").trim();
  const out = { deceased: false, deceasedDate: null, doNotSolicit: false, doNotContact: false,
                doNotMail: false, doNotEmail: false, pledgePayment: false, sustainerNote: false, matched: [] };
  if (!t) return out;
  const hit = (flag, re, label) => { const m = t.match(re); if (m) { out[flag] = true; out.matched.push(label || m[0]); return m; } return null; };

  // deceased — the worst possible false positive is calling the dead
  hit("deceased", /\bdeceased\b/i);
  hit("deceased", /passed away/i);
  hit("deceased", /\bdied\b/i);                     // "Died 2023. Family still gives."
  hit("deceased", /^d\.\s+/i, "d. <date>");            // "d. Nov 2023" — anchored so "Ph.D." can't match
  if (hit("deceased", /estate of decedent|\bbequest\b/i)) out.doNotSolicit = true; // an estate is never solicited
  let dm = t.match(/deceased\s+(\d{1,2}\/\d{4})/i) || t.match(/^d\.\s+([A-Za-z]{3,9}\.?\s+\d{4})/i);
  if (dm) out.deceasedDate = dm[1];

  // solicitation / contact / channel blocks
  hit("doNotSolicit", /do not solicit/i);
  hit("doNotSolicit", /no solicitation/i);
  hit("doNotSolicit", /\bDNS\b/);
  hit("doNotSolicit", /do not (mail or |mail\/)?call/i);  // a fundraiser's call IS an ask ("do not mail or call" blocks both)
  // BUILD-80 Part 4 — phrasings the v2 file planted that the conservative set
  // missed, each an unambiguous no-ask in a donor note:
  hit("doNotSolicit", /no more asks/i);                                  // "no more asks - complained about mail volume"
  hit("doNotSolicit", /remove(d)? from (all )?(appeals|solicitations)/i); // BUILD-82 v3 phrasing — an appeal IS an ask ("vendor mailing" still a pinned non-match)
  hit("doNotSolicit", /unsubscribed from (everything|all)\b/i);          // everything includes the ask
  if (hit("doNotSolicit", /removed from (the )?mailing list/i)) out.doNotMail = true; // leaving the LIST is leaving the asks; vendor-mailing note still a non-match
  hit("doNotContact", /do not contact/i);
  hit("doNotContact", /no further contact/i);
  hit("doNotMail", /do not mail\b/i);
  hit("doNotMail", /removed from (the )?mailing/i);
  hit("doNotMail", /stop (all )?mail\b/i);
  hit("doNotEmail", /do not e-?mail/i);
  hit("doNotEmail", /unsubscribed?\b/i);

  // contractual cadence + sustainer history (both are ROUTING facts, not blocks)
  hit("pledgePayment", /pledge (payment|installment)/i);
  hit("sustainerNote", /monthly recurring/i);
  hit("sustainerNote", /\bsustainer\b/i);
  hit("sustainerNote", /monthly (eft|ach|giver|donor|gift)/i);
  hit("sustainerNote", /recurring\b.*(cc|card) on file|\brecurring\b\s*[-–—]/i, "recurring - CC on file");
  return out;
}

// FIX-138. DOES THIS NOTE SAY THE DONOR DIED? "Husband passed away in 2021", "Tom died last spring" and "in memory of his deceased wife"
// are about somebody else, and a bequest is often a promise by somebody living. Who else a note can name has no end, so the rule asks
// for the donor's own death: the note opens with it ("Passed away 2022", "DECEASED | Spouse handles giving"), or names this donor
// ("Ada Seven died in March"), or is "d. Nov 2023" or "estate of decedent". Then what follows is read too: a date is fine, and a
// relative, another name, or a word or two ("Deceased: no", "Passed away - Tom") is not. Never when it asks or doubts. Anything else
// stays in the list, for a person to read: that is the safe mistake.
const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const HOW_SAID = "(?:recently|sadly|unfortunately),?\\s+";   // FIX-144: "Recently deceased", "Sadly, passed away"
const DIED = `(?:has\\s+|is\\s+|was\\s+|now\\s+|${HOW_SAID})*(?:deceased|passed away|died)(?!\\p{L})`;
const OWN_DEATH_RES = [new RegExp(`^[^\\p{L}\\d]*(?:${HOW_SAID})*(?:(?:the )?(?:donor|constituent|member)\\s+)?${DIED}`, "iu"), new RegExp(`^d\\.\\s*(?:${MONTH}\\.?\\s+)?\\d[\\d/]*`, "iu")];
const NAMED_DEATH_RE = new RegExp(`^[^\\p{L}\\d]*([^,;|\\n]+?)[\\s:-]+${DIED}`, "iu"), ESTATE_RE = /^([^]*?)\bestate of decedent\b/i;
const DOUBT_RE = /\?|\bnot (?:yet )?(?:sure|certain|confirmed|verified|deceased|dead)\b|\bun(?:confirmed|verified)\b|\b(?:maybe|possibly|might|in error|mistake|mistakenly|alive|still living|incorrect(?:ly)?|wrong(?:ly)?|rumou?r\w*)\b/i;
const RELATIVE_RE = /\b(husbands?|hubby|wife|wives|spouses?|partners?|significant other|widow(?:ed|er)?|fianc[eé]e?|mothers?|fathers?|moms?|mums?|dads?|parents?|step\w+|sons?|daughters?|child(?:ren)?|baby|brothers?|sisters?|siblings?|twins?|grand\w+|aunts?|uncles?|nieces?|nephews?|cousins?|in-laws?|relatives?|friends?|neighbou?rs?|colleagues?|co-?workers?|dogs?|cats?|pets?)(?!\p{L})/iu;
const WHEN_RE = new RegExp(`^(?:${MONTH}|(?:mon|tues|wednes|thurs|fri|satur|sun)day|spring|summer|fall|autumn|winter|year|month|week|in|on|at|of|as|per|last|this|early|late|approx|around|about|since|before|after|from|st|nd|rd|th)$`, "iu");
const ALSO_A_NAME_RE = /^\s*(?:april|may|june|august)\W*$/i;      // "Deceased - June" may be June
const NOT_A_NAME_RE = /^\s*(?:prefers|likes|volunteers|notify|stop|remove|mail|do not)\b/i;   // two words that are about the donor's mail, not who died
// FIX-144. What may stand before a last piece that is only the death: "Returned mail - deceased", "Status: deceased", "Major donor.
// Passed away 2023." Every word has to be one of these, or it may be somebody else's name, and the note goes to a person instead.
const PLAIN_BEFORE = new Set("status note update updated returned return undeliverable mail mailing mailings remove removed from the our all list lists major monthly annual regular lapsed former active inactive longtime long time donor volunteer board member obituary ncoa usps".split(" "));
const LAST_PIECE_RE = new RegExp(`^([^]*?(?:[.:;,|(\\u2013\\u2014-]\\s*|\\blist\\s+))${DIED}([^]*)$`, "iu");
const HOW_RE = /^\s*(?:(?:peacefully|quietly|suddenly|unexpectedly)\b|at home\b|in (?:his|her|their) sleep\b)/i;   // "Died peacefully at home"
const PER_RECORDS_RE = /\bper (?:the )?(?:NCOA|USPS)\b/i, THE_DONOR_RE = /^\s*(?:donor|constituent|member|individual)(?=\s*(?:$|[^\p{L}\s'\u2019]))/iu;
// "Deceased: no", "Deceased: 0": the field's own no. Nobody died, so there is nothing for a person to check.
const PLAIN_NO_RE = /^\W*(?:deceased|passed away|died)[\s:=(\u2013\u2014-]*(?:no|n|false|0+|none|n\/a)[\s).]*$/i;
export const noteSaysNobodyDied = text => PLAIN_NO_RE.test(String(text || "").trim());
const YES_RE = /^\s*(?:yes|y|true|confirmed)\b/i, NO_RE = /^\s*0+\s*\)?\s*$/;   // "Deceased: yes, husband" is not done at the yes, and "Deceased: 0" is a no
const wordsIn = s => s.match(/\p{L}+/gu) || [], shouts = s => s === s.toUpperCase();
const isWhen = s => wordsIn(s).every(w => WHEN_RE.test(w)) && !ALSO_A_NAME_RE.test(s);
const namesSomebody = s => !shouts(s) && wordsIn(s).some(w => /^\p{Lu}/u.test(w) && !WHEN_RE.test(w));
// What comes after the death: "Deceased board chair Bill" is Bill's, and so is "Passed away 2021: Tom".
function afterDeath(rest) {
  let s = rest.replace(PER_RECORDS_RE, " ").replace(YES_RE, "").replace(THE_DONOR_RE, "");
  while (HOW_RE.test(s)) s = s.replace(HOW_RE, "");
  return s;
}
function restIsAboutDonor(said) {
  const rest = afterDeath(said);
  const parts = rest.split(/([,;:|.(\n]|(?:^|\s)[-\u2013\u2014]+|[-\u2013\u2014]+\s)/), attached = parts[0];
  if (NO_RE.test(attached) || RELATIVE_RE.test(attached) || namesSomebody(attached) || (/^\s+\p{L}/u.test(attached) && !WHEN_RE.test(wordsIn(attached)[0]))) return false;
  for (let i = 1; i < parts.length; i += 2) {
    const sep = parts[i].trim(), said = YES_RE.test(parts[i + 1]), piece = parts[i + 1].replace(YES_RE, ""), words = wordsIn(piece);
    if (i === 1 && !attached.trim() && NO_RE.test(piece)) return false;   // not the minutes of "2021-03-04 00:00"
    if (said && /^\s*by\b/i.test(piece)) return true;    // "confirmed by her daughter"
    if (isWhen(piece)) continue;                     // a date, or nothing
    if (NOT_A_NAME_RE.test(piece)) return true;
    if (words.length <= 2) return false;             // "no", "unknown", "Tom", "husband Tom"
    if (/^[|;.]?$/.test(sep)) return true;           // a new sentence, of three words or more, is another subject
    const start = piece.replace(/^\s*(?:(?:her|his|their|the|late)\s+)+/i, " ");
    if (/^\s*widow/i.test(start)) return true;       // "Passed away last spring, widow is Helen": a widow is the donor's own
    return !(RELATIVE_RE.test(wordsIn(start)[0] || "") || shouts(piece) || (sep === "," ? namesSomebody(wordsIn(start)[0] || "") : namesSomebody(piece)));
  }
  return true;
}
// `signed`: a cell comment, where a name after a dash at the end is who wrote it ("passed away last spring - Cheryl").
export function noteSaysDonorDied(text, donorName, { signed = false } = {}) {
  // "DO NOT CALL - deceased" opens with the death once the no is read
  let t = String(text || "").trim().replace(/^(?:do not (?:call|contact|mail|e-?mail|solicit)[\s:;,.\u2013\u2014-]+)+/i, "");
  const by = signed && t.match(/\s+[-\u2013\u2014]\s*(\p{Lu}\p{L}*)$/u);
  if (by && !RELATIVE_RE.test(by[1])) t = t.slice(0, by.index);
  if (DOUBT_RE.test(t)) return false;
  let own = OWN_DEATH_RES.map(re => t.match(re)).find(Boolean);
  const named = !own && t.match(NAMED_DEATH_RE), estate = !own && t.match(ESTATE_RE);
  if (named && named[1].trim().includes(" ") && surelySamePerson({ name: named[1] }, { name: donorName })) own = named;
  if (!own && estate) { const before = estate[1].replace(/^(?:bequest|gift|from|the|\P{L})+/iu, ""); if (!RELATIVE_RE.test(before) && !namesSomebody(before)) own = estate; }
  if (own) return restIsAboutDonor(t.slice(own[0].length));
  const last = t.match(LAST_PIECE_RE), before = last ? wordsIn(last[1]) : [];
  return !!last && (before.length > 0 || /\d{4}|\d\/\d/.test(last[1])) && before.every(w => PLAIN_BEFORE.has(w.toLowerCase()))
    && isWhen(afterDeath(last[2])) && restIsAboutDonor(last[2]);
}

// ── BUILD-80 Part 7 — organisations, DAFs, anonymous, estates ──────────────
// A grant cycle is not a giving cadence: an organisation must never see a
// person surface (drift, re-engage, needs-attention-as-a-person). Detection:
// an org-shaped name (Church, Foundation, Charitable, Fund, Inc, Bank,
// Trust, Corp, Estate of, Ministries, Fellowship, …) or a name with no
// first/last split that isn't a person's. "Estate of X" is an organisation
// that arrives deceased and never solicited. The anonymous family
// (Anonymous, ANONYMOUS DONOR, Anon., Cash donor) collapses to ONE holding
// record per import — different people, no cadence, no lists.
const ORG_NAME_RE = /\b(church|foundation|charitable|fund|inc\.?|bank|trust|corp(oration)?\.?|estate of|ministries|fellowship|llc|company|co\.|university|college|school|rotary|club|association|society|committee|giving)\b/i;
const ANON_RE = /^(anonymous( donor)?|anon\.?|cash donor)$/i;
export function detectDonorKind(name) {
  const n = String(name || "").trim();
  if (!n) return null;
  if (ANON_RE.test(n)) return "anonymous";
  if (/^estate of\s+/i.test(n)) return "organisation";
  if (ORG_NAME_RE.test(n)) return "organisation";
  return null;
}

// localCivilToday() — today's date on the CALENDAR THE CALLER IS LOOKING AT,
// built from the local clock's own Y/M/D. Never `toISOString()`, which is a UTC
// calendar date and is a different day for a third of every day in the Americas.
export function localCivilToday(now = new Date()) {
  const pad = n => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// ── BUILD-84 P0-2 — A DONOR RECORD IS NAMEABLE THREE WAYS ──────────────────
// One function decides whether a row can become a donor, and every importer
// calls it: the CSV donor path, the CSV transaction path and the workbook.
// Before this build each path asked its own question, and all three asked the
// same wrong one — "is there a person name or an email?" — so a 444-row file
// of nonprofits set 245 rows aside under "no name or email" while every one of
// those rows carried an organization name and most carried a phone number.
//
// On a real donor file the same rule quietly drops foundations, churches,
// businesses, donor-advised funds, estates and civic clubs — the records that
// frequently carry the LARGEST gifts in the file.
//
// The rules, in order:
//   · organization present  → the ORGANIZATION is the donor. A person name on
//     the same row is the CONTACT on it, never folded into the donor's name.
//   · person name only      → an individual.
//   · email only            → nameable; the display name is filled in by the
//     caller ("Unnamed donor (line N)" + needs-name), unchanged from before.
//   · none of the three     → set aside, reason NAMEABILITY_REASON.
export const NAMEABILITY_REASON = "no name, email, or organization";
export const DONOR_KIND_PERSON = "person";
export const DONOR_KIND_ORGANISATION = "organisation";

export function resolveDonorIdentity({ name, organization, email } = {}) {
  const person = String(name ?? "").trim();
  const org = String(organization ?? "").trim();
  const mail = String(email ?? "").trim();
  const nameable = !!(person || org || mail);
  if (org) {
    return { nameable: true, displayName: org, contactName: person || null,
             kind: DONOR_KIND_ORGANISATION, hasName: true, source: "organization" };
  }
  if (person) {
    // A person-name column can still be holding an organisation ("Rotary Club
    // of Wilmore") — BUILD-80 Part 7's reading of the name itself still
    // applies when no organization column exists to say so outright.
    const inferred = detectDonorKind(person);
    return { nameable: true, displayName: person, contactName: null,
             kind: inferred === "anonymous" ? "anonymous"
                 : inferred === "organisation" ? DONOR_KIND_ORGANISATION : DONOR_KIND_PERSON,
             hasName: true, source: inferred ? "name-reads-as-" + inferred : "name" };
  }
  return { nameable, displayName: "", contactName: null,
           kind: nameable ? DONOR_KIND_PERSON : null, hasName: false,
           source: nameable ? "email" : null,
           reason: nameable ? null : NAMEABILITY_REASON };
}

// ── BUILD-84 P0-3 — A STAGE ASSIGNMENT STATES THE INPUT IT USED ────────────
// The pre-import screen offered "SMART STAGE ASSIGNMENT PREVIEW — qualify ×
// 159, prospect × 40. Based on giving history." over a file with no gift data
// at all: $0 imported, no amount column, no date column. The split came from
// `inferStage`'s contact-info fallback, which is a reachability rule, not a
// giving history — and the sentence under it named a basis that was not there.
// That is IMPORT_PROMISE_FIELDS in a different costume: a screen states a
// figure and names its basis, so the basis has to be real and readable.
//
// The basis is DECLARED here, once, as a field list, and the sentence is
// derived from the entries that are actually mapped. A basis that cannot be
// read back off the mapping cannot be claimed.
export const STAGE_BASIS_FIELDS = [
  { key: "lifetime", label: "lifetime giving",
    mapped: m => !!(m.total || m.lastAmount || m.yearColumns || m.amount) },
  { key: "lastGift", label: "last gift date",
    mapped: m => !!(m.lastGift || m.yearColumns || m.date) },
];

// stageAssignmentBasis(mapped) — `mapped` is a plain record of which giving
// inputs this import actually has: { total, lastAmount, lastGift, amount,
// date, yearColumns } (booleans or header names). Returns the fields that are
// present, whether a stage may be inferred at all, and the sentence the screen
// prints — never a hand-written one.
export function stageAssignmentBasis(mapped = {}) {
  const fields = STAGE_BASIS_FIELDS.filter(f => f.mapped(mapped));
  const hasGivingData = fields.length > 0;
  const names = fields.map(f => f.label);
  const list = names.length === 2 ? `${names[0]} and ${names[1]}` : names.join("");
  return {
    fields, hasGivingData,
    // The single stage a gift-less file assigns. One stage, no distribution.
    fallbackStage: "prospect",
    sentence: hasGivingData
      ? `Based on ${list}.`
      : "No giving data in this file, so everyone starts in the same stage. Drag from the Kanban after import.",
  };
}

// FIX-33: "A & B Last" / "A and B Last": the two first names and the shared
// surname, or null. Read off the display name, because matchNameKey drops "&".
function coupleFormOf(display) {
  const m = String(normalizeName(display) || "").replace(/\s+/g, " ").trim()
    .match(/^([\p{L}'’.-]+)\s*(?:&|\band\b)\s*([\p{L}'’.-]+)\s+([\p{L}'’.-]+(?:\s[\p{L}'’.-]+)?)$/iu);
  return m ? { firsts: [m[1].toLowerCase(), m[2].toLowerCase()], last: m[3].toLowerCase() } : null;
}
// Does couple form `c` name person `p` (same surname, p's first name one of the two)?
function coupleNamesPerson(c, p) {
  if (!c.couple || p.couple || p.household) return false;
  const t = p.key.split(" ");
  return t.length >= 2 && c.couple.last.replace(/[^\p{L}\p{N} ]/gu, "") === t.slice(1).join(" ")
    && c.couple.firsts.some(f => f.replace(/[^\p{L}\p{N}]/gu, "") === t[0]);
}

// ── BUILD-80 Part 6 — WHO IS WHO: the identity resolver ────────────────────
// Grouping order: (1) external donor ID, when a column is recognised as one
// — stored as TEXT, leading zeros kept; a spreadsheet-damaged ID (1.23E+05)
// is lossy and never groups; an ID shared by two DIFFERENT names never
// groups and flags both sides. (2) email, only when it is a REAL address
// (emailIdentity) — and only joining names that are compatible: one email in
// front of two distinct people is a household candidate, not a merge.
// (3) the matching name (matchNameKey). Household forms ("Mr. and Mrs. X Y",
// "The Y Family") never auto-merge with the person by name alone — they
// join only via a shared ID or a shared real email, and otherwise surface
// as household candidates. Every union is LOGGED with its reason so the
// merge review list can show — and undo — what the importer decided.
export function resolveIdentities(rows = [], txMap = {}, opts = {}) {
  const headers = rows.length ? Object.keys(rows[0]) : [];
  const donorIdCol = opts.donorIdColumn !== undefined ? opts.donorIdColumn
    : findDonorIdHdr(headers.filter(h => h !== txMap.externalId));
  const damagedId = v => /e\+/i.test(v) || /^\d+\.\d+$/.test(v);
  const displayNameOf = row => {
    const rawName = txMap.donorName ? String(row[txMap.donorName] || "").trim() : "";
    const first = txMap.firstName ? String(row[txMap.firstName] || "").trim() : "";
    const last = txMap.lastName ? String(row[txMap.lastName] || "").trim() : "";
    const orgName = txMap.orgName ? String(row[txMap.orgName] || "").trim() : "";
    return { display: rawName || [first, last].filter(Boolean).join(" ") || orgName,
             fromNameCol: rawName, fromParts: [first, last].filter(Boolean).join(" ") };
  };

  // pass 1 — which IDs are damaged or shared by different people
  // FIX-33: under ONE source id, a couple form that names the person
  // ("Jeffrey & Jessica Morales" beside "Jeffrey Morales") is the same record:
  // the old system already joined them, and treating the id as shared by two
  // people split 50 of 1,000 real donors in two. This applies to the id only;
  // an email or a name alone still never folds a couple into a person.
  const idNames = new Map();
  for (const row of rows) {
    const id = donorIdCol ? String(row[donorIdCol] ?? "").trim() : "";
    if (!id || damagedId(id)) continue;
    const display = displayNameOf(row).display;
    const mk = matchNameKey(display);
    if (!mk.key) continue;
    mk.couple = coupleFormOf(display);
    if (!idNames.has(id)) idNames.set(id, []);
    const list = idNames.get(id);
    if (!list.some(x => matchNamesCompatible(x, mk) || coupleNamesPerson(x, mk) || coupleNamesPerson(mk, x))) list.push(mk);
  }
  const conflictedIds = new Set([...idNames.entries()].filter(([, l]) => l.length > 1).map(([id]) => id));

  // pass 2 — union-find over per-row identities
  const parent = [];
  const find = x => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const groupMeta = [];   // gid → { label } (first identity seen, for the log)
  const log = [];
  const union = (a, b, reason) => {
    const ra = find(a), rb = find(b);
    if (ra === rb) return ra;
    parent[rb] = ra;
    log.push({ reason, surviving: groupMeta[ra].label, folded: groupMeta[rb].label });
    return ra;
  };
  const newGid = label => { const g = parent.length; parent.push(g); groupMeta.push({ label }); return g; };

  const byId = new Map(), byName = new Map(), byEmail = new Map();
  const rowInfo = [];
  for (const row of rows) {
    const dn = displayNameOf(row);
    const mk = matchNameKey(dn.display);
    const idRaw = donorIdCol ? String(row[donorIdCol] ?? "").trim() : "";
    const damaged = !!(idRaw && damagedId(idRaw));
    const vid = idRaw && !damaged && !conflictedIds.has(idRaw) ? idRaw : null;
    const vem = emailIdentity(txMap.donorEmail ? row[txMap.donorEmail] : "");
    const nameConflict = !!(dn.fromNameCol && dn.fromParts &&
      matchNameKey(dn.fromNameCol).key && matchNameKey(dn.fromParts).key &&
      !matchNamesCompatible(matchNameKey(dn.fromNameCol), matchNameKey(dn.fromParts)));

    let gid = null;
    const label = dn.display || vem || (idRaw ? `ID ${idRaw}` : "(no identity)");
    if (vid && byId.has(vid)) gid = find(byId.get(vid));
    // email joins only compatible names (household forms count as compatible)
    let emailEntry = null;
    if (vem) {
      const list = byEmail.get(vem) || [];
      emailEntry = list.find(e => !mk.key || !e.mk.key || matchNamesCompatible(e.mk, mk)) || null;
      if (emailEntry) {
        const eg = find(emailEntry.gid);
        gid = gid === null ? eg : union(gid, eg, `email ${vem}`);
      }
    }
    // exact matching-name joins — but a household form never joins a person
    // by name alone, and a name never joins across two different known IDs
    if (mk.key && byName.has(mk.key)) {
      const cand = find(byName.get(mk.key));
      const candIds = groupMeta[cand].idSet || null;
      const crossesIds = vid && candIds && candIds.size && !candIds.has(vid);
      // Same name, two DIFFERENT real emails = two people until a human says
      // otherwise (the same rule IDs get) — never a name-only merge across
      // distinct addresses.
      const candEmails = groupMeta[cand].emailSet || null;
      const crossesEmails = vem && candEmails && candEmails.size && !candEmails.has(vem);
      const bothHouseholdSafe = !(mk.household && !(groupMeta[cand].sawHousehold));
      if (!crossesIds && !crossesEmails && (bothHouseholdSafe || gid !== null)) {
        gid = gid === null ? cand : union(gid, cand, `name "${mk.key}"`);
      }
    }
    let via = "first row";
    if (gid !== null) via = vid && byId.has(vid) && find(byId.get(vid)) === find(gid) ? `ID ${vid}` : (emailEntry ? `email ${vem}` : "name");
    if (gid === null) gid = newGid(label);
    const rg = find(gid);
    const giftId = txMap.externalId ? String(row[txMap.externalId] ?? "").trim() : "";
    (groupMeta[rg].members = groupMeta[rg].members || []).push({ label, via, giftId });
    // register + group attributes
    if (vid) {
      byId.set(vid, rg);
      (groupMeta[rg].idSet = groupMeta[rg].idSet || new Set()).add(vid);
    }
    // FIRST claimant keeps the name (deterministic): when two distinct-email
    // people share a name, an email-less row of that name attaches to the
    // earliest, and a re-run groups identically.
    if (mk.key && !mk.household && !byName.has(mk.key)) byName.set(mk.key, rg);
    if (mk.key && mk.household) {
      groupMeta[rg].sawHousehold = true;
      if (!byName.has(mk.key)) byName.set(mk.key, rg);
    }
    if (vem) {
      const list = byEmail.get(vem) || [];
      if (emailEntry) emailEntry.gid = rg;
      else list.push({ gid: rg, mk });
      byEmail.set(vem, list);
      (groupMeta[rg].emailSet = groupMeta[rg].emailSet || new Set()).add(vem);
    }
    rowInfo.push({ gid: rg, idRaw, damaged, conflicted: !!(idRaw && conflictedIds.has(idRaw)), vem, mk, nameConflict });
  }

  // household candidates: one real email, several groups behind it
  const householdCandidates = [];
  for (const [em, list] of byEmail) {
    const gids = [...new Set(list.map(e => find(e.gid)))];
    if (gids.length > 1) householdCandidates.push({ email: em, names: gids.map(g => groupMeta[g].label) });
  }

  // The MERGE REVIEW LIST (Part 6.2): one entry per group assembled from
  // more than one distinct identity label — the surviving record, every
  // variant that folded into it with its reason and its gift ids (so an
  // undo can split the gifts back out).
  const mergeReview = [];
  const seenRoots = new Set();
  for (let g = 0; g < parent.length; g++) {
    const root = find(g);
    if (seenRoots.has(root)) continue;
    seenRoots.add(root);
    const members = [];
    for (let h = 0; h < parent.length; h++) if (find(h) === root && groupMeta[h].members) members.push(...groupMeta[h].members);
    const byLabel = new Map();
    for (const m of members) {
      if (!byLabel.has(m.label)) byLabel.set(m.label, { label: m.label, via: m.via, rows: 0, giftIds: [] });
      const e = byLabel.get(m.label);
      e.rows++;
      if (m.giftId) e.giftIds.push(m.giftId);
    }
    if (byLabel.size > 1) {
      const variants = [...byLabel.values()];
      mergeReview.push({ surviving: variants[0].label, folded: variants.slice(1) });
    }
  }
  return {
    donorIdCol,
    keys: rowInfo.map(r => `grp_${find(r.gid)}`),
    rowInfo,
    conflictedIds: [...conflictedIds],
    log,
    mergeReview,
    householdCandidates,
  };
}
