// shared/importShape/systems/fundgrants.js · a grant list from a donor-advised fund's sponsor, whoever the sponsor is. FIX-112.
//
// The money is the sponsor's, and the person who recommended the grant has a soft credit for it (shared/giftCredit.js).
// So the sponsor is the giver, "Recommended by" is the Soft Credit column the reader already knows, and the fund's own
// name goes on the gift's note: it is not one of the charity's funds. A list that never says who sent it asks once.
const s = v => (v == null ? "" : String(v)).replace(/\s+/g, " ").trim();
const norm = h => s(h).toLowerCase().replace(/[_]+/g, " ").replace(/\s+/g, " ");
const SPONSOR = ["sponsor", "sponsor name", "sponsoring organization", "sponsoring organisation", "sponsoring charity", "daf sponsor", "grantor", "grantmaker"];
const FUND = ["fund name", "daf name", "donor advised fund", "donor-advised fund", "donor advised fund name", "donor-advised fund name", "advised fund name", "giving account name", "giving account"];
const BY = ["recommended by", "grant recommended by", "recommender", "recommender name", "grant recommender", "recommending donor", "donor advisor", "advisor name"];
const DATE = ["grant date", "date of grant", "effective date", "grant effective date", "date approved", "payment date"], AMOUNT = ["grant amount", "amount of grant", "net grant amount"];
const ID = ["grant id", "grant number", "grant #", "grant no"];
// a column that already says who gave: then it is somebody's own list, read as it always was
const NAMED = ["name", "donor", "donor name", "full name", "first name", "last name", "donor first name", "donor last name", "organization", "company", "funder", "funder name", "foundation", "customer", "email", "donor email"];
// how it was asked for, or nobody: not a person's name
const NOBODY = /^(anonymous( donor)?|not (shared|provided|disclosed)|undisclosed|withheld|n\/?a|none|unknown|online( at .+)?|phone|mail|automatic|recurring|standing (grant|order)|scheduled|yes|no)$/i;
const ASKED = "Sent by";
export const SPONSOR_QUESTION = "Which organization sent these grants?";

export const SHAPES = [
  {
    key: "fund_grants", system: "donor-advised fund", part: "grants", adaptive: true, creditRole: "recommender",
    signals: ["grant date", "grant amount"],
    test: hs => { const has = l => l.some(h => hs.has(h)); return has(DATE) && has(AMOUNT) && (has(SPONSOR) || has(FUND) || has(BY)) && !has(NAMED); },
    // two sponsors can number a grant alike, so the ID carries whose it is
    giftKey: (id, giver) => `grant:${s(giver).toLowerCase().replace(/[^a-z0-9]+/g, "-")}:${id}`,
    columns: {
      ...Object.fromEntries([...SPONSOR, norm(ASKED)].map(h => [h, "org"])), ...Object.fromEntries(FUND.map(h => [h, "giftNote"])), ...Object.fromEntries(BY.map(h => [h, "softCredit"])),
      ...Object.fromEntries(DATE.map(h => [h, "date"])), ...Object.fromEntries(AMOUNT.map(h => [h, "amount"])), ...Object.fromEntries(ID.map(h => [h, "giftId"])),
      "purpose": "giftNote", "grant purpose": "giftNote", "special purpose": "giftNote", "designation": "giftNote", "grant status": "status",
    },
    rows,
  },
];

function rows(t, { answers = {}, readName }) {
  const hs = t.header.map(norm), at = l => hs.findIndex(h => l.includes(h));
  const at1 = l => l.map(h => hs.indexOf(h)).find(i => i >= 0) ?? -1, amt = at1(AMOUNT);
  const by = at(BY), sp = at(SPONSOR), real = t.body.filter(b => b.cells && !b.blank && !b.repeatHeader);
  const ask = sp < 0 || real.every(b => !s(b.cells[sp])), said = s(answers.grantSponsor).slice(0, 200), w = t.header.length;
  const body = t.body.map(b => {
    if (b.blank || b.repeatHeader) return b;
    const cells = [...b.cells], raw = b.raw ? [...b.raw] : [...b.cells];
    if (by >= 0) cells[by] = raw[by] = recommenders(cells[by], readName, ask ? said : s(cells[sp]));
    if (ask) { for (let i = cells.length; i < w; i++) cells[i] = raw[i] = ""; cells[w] = raw[w] = said; }
    return { ...b, cells, raw };
  });
  // unanswered, the rows wait: nobody is guessed
  const question = ask ? { id: "grantSponsor", kind: "text", optional: !!said, ...(said ? { answer: said } : {}), text: SPONSOR_QUESTION, label: "Organization",
    hint: "The file says who recommended each grant, not who sent the money. The gift is that organization's, and the person who recommended it has a soft credit." } : null;
  const unused = Object.fromEntries(hs.map((h, i) => [i, AMOUNT.includes(h) && i !== amt ? `the list also has "${t.header[amt]}", which is the one read` : null]).filter(([, why]) => why));
  return { ...t, body, unused, ...(ask ? { header: [...t.header, ASKED], used: [...t.used, true] } : {}), question, noName: ask && !said ? "waiting for your answer: which organization sent these grants" : null };
}

// "Ann Lee, Bo Reed" is two people and "Ann Lee, Bo Reed and Cy Poe" three; "Lee, Ann" and "Van Dyke, Ann Marie" are one, last name first.
const LAST_FIRST = /^(van|von|de|del|della|di|da|la|le|st\.?|mc|mac|el|al|ten|ter)\s/i;
function apart(x) {
  const l = x.split(/\s*,\s*/).map(p => p.replace(/^(and|&)\s+/i, "")).filter(Boolean), full = p => /\S\s+\S/.test(p);
  if (l.length < 2 || LAST_FIRST.test(l[0])) return [x];
  const out = [];
  for (const p of l) {
    const two = p.split(/\s*&\s*|\s+and\s+/i);
    if (!two.every((n, i) => full(n) || (i === 0 && two.length === 2 && full(two[1])))) return [x];   // "Lee, Ann" and "Lee, Ann and Bo" are last name first
    if (two.every(full)) out.push(...two); else out.push(p);   // "Bo and Cy Poe" stay a couple
  }
  return out;
}
const bare = v => s(v).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
// The sponsor recommending its own grant has no credit beside the gift.
// "Ann Lee; Bo Lee" is two people, "Ann and Bo Lee" a couple (the import's own couple rule), and "Anonymous" nobody.
function recommenders(cell, readName, sponsor) {
  return s(cell).split(/\s*;\s*/).flatMap(apart).filter(x => x && !NOBODY.test(x) && bare(x) !== bare(sponsor)).map(x => readName({ full: x }).name).filter(Boolean).join("; ");
}
