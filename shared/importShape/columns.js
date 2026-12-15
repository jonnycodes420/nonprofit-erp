// shared/importShape/columns.js · what a column holds: evidence for a mapping choice, the money columns, the mapping it guesses.
//
// SPLIT-5: moved VERBATIM from shared/importShape.js, which stays as the index. Nothing in it changed.
import { YEAR_HDR_PAT, normalizeHeader, headerTokens, MEASUREMENT_QUALIFIERS, MONEY_WORDS } from "./headers.js";
import { normalizeDate, normalizeMoney, inferAmountConvention, moneyOptsFor } from "./cells.js";
import { BIRTHDAY_HDR, WEALTH_HDR, WEALTH_SCORE_HDR } from "./flags.js";
import { detectOwnerColumn } from "./owners.js";

// ── BUILD-79 Part 5 — a column that fails its own type check cannot be
// mapped to that type. The evidence is computed from the VALUES (all of them,
// not a 10-row sample) and shown with every guess/refusal:
//   "_5 → email: 0 of 2,438 values contain @; 2,391 look like phone numbers".
const PHONE_SHAPE_RE = /^[+()\d][\d\s().+-]{6,}$/;
export function columnTypeEvidence(field, values = []) {
  const vals = values.map(v => String(v ?? "").trim()).filter(Boolean);
  const n = vals.length;
  const fmtN = x => x.toLocaleString();
  if (!n) return { ok: true, summary: "no values to check" };
  if (field === "email") {
    const at = vals.filter(v => v.includes("@")).length;
    const phoneish = vals.filter(v => PHONE_SHAPE_RE.test(v)).length;
    const ok = at / n >= 0.1;
    return { ok, summary: `${fmtN(at)} of ${fmtN(n)} values contain @` + (phoneish > n / 2 ? `; ${fmtN(phoneish)} look like phone numbers` : "") };
  }
  if (field === "phone") {
    const ph = vals.filter(v => (v.match(/\d/g) || []).length >= 7).length;
    return { ok: ph / n >= 0.1, summary: `${fmtN(ph)} of ${fmtN(n)} values look like phone numbers` };
  }
  if (field === "lastGift") {
    const parsed = vals.filter(v => normalizeDate(v).value != null).length;
    return { ok: parsed / n >= 0.1, summary: `${fmtN(parsed)} of ${fmtN(n)} values parse as dates` };
  }
  if (field === "total" || field === "lastAmount") {
    const vOpts = moneyOptsFor(vals);
    const parsed = vals.filter(v => { const r = normalizeMoney(v, vOpts); return r.value != null && /\d/.test(v); }).length;
    return { ok: parsed / n >= 0.1, summary: `${fmtN(parsed)} of ${fmtN(n)} values parse as amounts` };
  }
  if (field === "gifts") {
    const ints = vals.filter(v => /^\d{1,5}$/.test(v)).length;
    return { ok: ints / n >= 0.1, summary: `${fmtN(ints)} of ${fmtN(n)} values are whole numbers` };
  }
  return { ok: true, summary: "" };
}

// validateMappingChoice(headers, rows, header, field) — the type check above,
// plus the relationship rules a shape can see: a Spouse-ish column can never
// take a name role while the file carries a real name column for that role.
const SPOUSE_HDR_RE = /\bspouse|partner\b/i;
export function validateMappingChoice(headers = [], rows = [], header, field) {
  if (!field) return { ok: true, summary: "" };
  const hs = headers.map(h => String(h));
  if ((field === "_lastName" || field === "_firstName" || field === "name") && SPOUSE_HDR_RE.test(String(header))) {
    const want = field === "_lastName" ? /^(last\s*name|lastname|surname|family name)$/i
               : field === "_firstName" ? /^(first\s*name|firstname|given name)$/i
               : /^(name|full ?name|donor ?name)$/i;
    const real = hs.find(h => want.test(h.trim()));
    if (real) return { ok: false, summary: `“${header}” is a spouse column and this file already has “${real}” — a first name plus a spouse's first name is not a person` };
  }
  const ev = columnTypeEvidence(field, rows.map(r => r[header]));
  if (!ev.ok) return { ok: false, summary: ev.summary + " — refused" };
  return { ok: true, summary: ev.summary };
}

// BUILD-79 Part 3.1 / BUILD-84 P0-1 — the INDEPENDENT amount scan. The dollar
// line's left side must come from the raw file, never from the mapping: when
// no amount column is mapped, both sides of the old dollar equation were zero,
// so a file whose own TOTAL row read $2,035,978.52 reported "Balanced · $0".
//
// BUILD-84 rewrote WHICH columns it reads. The old rule was "every column
// whose cells parse as money, most currency-shaped cells wins, $-signs break
// ties" — with column order as the silent final tiebreak. On a 444-row
// prospect-research file that made `drive_min_from_wilmore` (drive time, in
// minutes) the file's money at $12,840, while `revenue`, `contributions`,
// `deficit` and `contrib_lost_yoy` sat unread. Being numeric is not evidence
// of being money.
//
// A column qualifies on POSITIVE evidence only:
//   · a currency symbol, a thousands separator or a two-decimal fraction in a
//     meaningful share (≥20%) of its non-empty values, OR
//   · a money word in the header (MONEY_WORDS).
// and is disqualified, regardless of the above, when the header carries a
// measurement qualifier (MEASUREMENT_QUALIFIERS — min, pct, year, ein, id…).
//
// EVERY qualifying column is scanned and returned with its own subtotal.
// Nothing is collapsed into a single anonymous figure, and nothing is picked
// as "the best of a bad set": when none qualifies the answer is null, which
// the receipt renders as a sentence.
const VALUE_CURRENCY_SHARE = 0.2;   // "a meaningful share" of non-empty values
const CURRENCY_MARK_RE = /[$£€¥₹]|\d[.,]\d{3}\b|\d[.,]\d{2}(?!\d)/;
export function amountColumnEvidence(header, values = []) {
  const tokens = headerTokens(header);
  if (!tokens.length) return { qualifies: false, why: "the column has no header to read" };
  const qualifier = tokens.find(w => MEASUREMENT_QUALIFIERS.has(w));
  if (qualifier)
    return { qualifies: false, why: `“${qualifier}” makes this a measurement, not money`, disqualifiedBy: qualifier };
  const moneyWord = tokens.find(w => MONEY_WORDS.has(w));
  const vals = values.map(v => String(v ?? "").trim()).filter(Boolean);
  const marked = vals.filter(v => CURRENCY_MARK_RE.test(v)).length;
  const share = vals.length ? marked / vals.length : 0;
  if (moneyWord) return { qualifies: true, why: `the header says “${moneyWord}”`, moneyWord, markedShare: share };
  if (vals.length >= 5 && share >= VALUE_CURRENCY_SHARE)
    return { qualifies: true, why: `${marked} of ${vals.length} values carry a currency symbol, a thousands separator or cents`, markedShare: share };
  return { qualifies: false,
           why: vals.length ? "no money word in the header and the values are bare numbers" : "no values to read",
           markedShare: share };
}

export function scanAmountShapedColumns(headers = [], rows = []) {
  const columns = [];
  for (const h of headers.map(x => String(x))) {
    if (YEAR_HDR_PAT.test(h)) continue;           // a year column is a gift column, configured on its own
    const values = rows.map(r => r[h]);
    const ev = amountColumnEvidence(h, values);
    if (!ev.qualifies) continue;
    // BUILD-80 Part 1 — the scan speaks the same closed grammar as the import:
    // "1.250,00" and "2 000,00" are currency (convention-inferred), and a
    // trap like "$1,5000" is NOT — the scan's sum is the number the summary
    // shows as "in your file", so it must be the convention-correct one.
    const conv = inferAmountConvention(values);
    const cellOpts = conv.columnConvention === "eu" ? { convention: "eu" } : {};
    let nonEmpty = 0, currency = 0, dollarSigns = 0, sum = 0;
    for (const r of rows) {
      const raw = String(r[h] ?? "").trim();
      if (!raw) continue;
      nonEmpty++;
      if (!/\d/.test(raw)) continue;
      const { value, blank } = normalizeMoney(raw, cellOpts);
      if (!blank && value != null && Math.abs(value) < 1e9) {
        currency++; sum += value;
        if (raw.includes("$")) dollarSigns++;
      }
    }
    // The header may say "amount" over a column of prose; the VALUES still
    // have to read as numbers before a subtotal is claimed for them.
    if (nonEmpty < 5 || currency < 5 || currency / nonEmpty < 0.5) continue;
    columns.push({ header: h, nonEmpty, currencyCells: currency, dollarSigns,
                   sum: Math.round(sum * 100) / 100, why: ev.why });
  }
  if (!columns.length) return null;
  // Strongest evidence first, so a receipt that has room for one name shows the
  // most money-like column: $-signs, then cells read, then subtotal.
  columns.sort((a, b) => (b.dollarSigns - a.dollarSigns) || (b.currencyCells - a.currencyCells) || (b.sum - a.sum));
  const total = Math.round(columns.reduce((s2, c) => s2 + c.sum, 0) * 100) / 100;
  return {
    columns,
    // `header`/`sum` are the STRONGEST SINGLE column and its own subtotal —
    // never a cross-column collapse, because two money columns added together
    // are not a figure anyone can check. `total` is the sum across all of
    // them and is only meaningful next to the list. A caller that anchors an
    // equation must read `unambiguous` (or find the column it actually
    // mapped in `columns`) before using either.
    header: columns[0].header,
    sum: columns[0].sum,
    total,
    unambiguous: columns.length === 1,
  };
}

// groupTransactions(items) — the core "group a raw gift ledger by donor" step.
// items: [{ key, donor, gift }]  (key = dedup key, gift may be null).
// The FIRST occurrence of a key defines the canonical donor; later rows only
// fill in blank scalar fields (never overwrite a non-blank value). Every
// non-null gift becomes a gift row carrying its donor's index in `donors` —
// exactly the { donors, gifts:[{donorIndex}] } shape /donors/import-combined
// consumes, so the server dedupes, attaches, recalcs, and re-infers stage.
export function autoDetectTxMapping(headers, rows) {
  // BUILD-77 Part 3d — auto-map by header name for EVERY field the schema
  // has. A real export's Phone/Address/City/State/ZIP columns used to be
  // silently discarded ("an org that imports and then cannot mail anyone has
  // lost the thing they came for"); anything that still has no home is named
  // on the mapping screen and requires an acknowledgement before the write.
  // BUILD-88a A.7 — the CSV mapper's vocabulary is now the SAME vocabulary the
  // workbook mapper has had since BUILD-82 (STANDARD_GIFT_FIELDS): Fund and
  // Designation have a standard home, Payment Method has its own, and a
  // legacy/reference id is a gift id. Before this, Fund fell through to
  // Campaign-or-nothing and Payment Method was read as the GIFT TYPE, which is
  // how "Fund → new custom field" and "Payment Method → type" reached a real
  // org's receipt. A column with a standard home never falls through to custom.
  const map = { donorName:"",firstName:"",lastName:"",orgName:"",donorEmail:"",amount:"",date:"",type:"",campaign:"",notes:"",phone:"",address:"",city:"",state:"",zip:"",owner:"",externalId:"",fund:"",paymentMethod:"",donorType:"",
                // BUILD-98 Part 1 — a gift's soft credit, tribute and matching employer.
                softCreditName:"",softCreditAmount:"",tributeType:"",tributeName:"",tributeNotify:"",matchEmployer:"",
                // BUILD-98 Part 6 — a wealth screen the old CRM already paid for.
                wealthRating:"",wealthCapacity:"",wealthDate:"",
                wealthScore:"",   // WEALTH-1: Steward's own 1 to 5
                // PARITY-3 6a — the person's birthday (month and day; year optional).
                birthday:"",
                // DATES-1 — the short "About them" note read first on the profile.
                aboutThem:"",
                // BUILD-99 (major gifts) Part 6 — A PROPOSAL IS NOT A GIFT, and
                // the mapper has to be able to say so. A row carrying an ask
                // amount and an open stage is money that has NOT arrived; without
                // these targets the only homes for it were `amount` (which would
                // book it as cash) and a custom field (which would lose it).
                // `owner` above is the Portfolio Owner target and already exists
                // (BUILD-36 B2), surfaced here rather than invented again.
                proposalPurpose:"",proposalAmount:"",proposalStage:"",proposalCloseDate:"",proposalProbability:"" };
  const sample = rows.slice(0,10);
  for (const h of headers) {
    // FIX-33: test the header as written AND as its tokens (normalizeHeader),
    // so "E-mail Address", "Phone #" and "Fund/Designation" reach the same
    // homes as "Email", "Phone" and "Fund". Every pattern stays anchored to
    // the whole header.
    const hl = h.toLowerCase().trim(), norm = normalizeHeader(h);
    const T = re => re.test(hl) || re.test(norm);
    if (!map.donorName  && /^(name|full.?name|donor.?name|donor|contact|constituent)$/.test(hl)) map.donorName  = h;
    if (!map.firstName  && /^first.?name$/.test(hl))                                    map.firstName = h;
    if (!map.lastName   && /^last.?name$/.test(hl))                                     map.lastName  = h;
    if (!map.orgName    && /^(org(anization)?.?name|company)$/.test(hl))                map.orgName   = h;
    if (!map.donorEmail && T(/^(email|email.?address|e-?mail|e mail( address)?)$/))                          map.donorEmail = h;
    // BUILD-45 §1.2 F-4 — a source-system gift/transaction id is the ONLY safe
    // gift dedup key; (donor, amount, date) never is. Anchored so a bare "ID"
    // (usually the donor id) or "Donor ID" is never grabbed.
    // A.7 — "Legacy ID" and a bare "Ref" join the family: a source-system gift
    // reference is the only safe gift dedup key, and the one that makes a
    // re-import of the same file a no-op. Still anchored so a bare "ID" or
    // "Donor ID" (the DONOR key) is never grabbed.
    if (!map.externalId && /^(gift.?id|gift.?ref(erence)?|legacy.?(id|ref|gift.?id)|transaction.?id|txn.?id|payment.?id|external.?id|ref|ref.?(no|number|id)|reference(.?(no|number|id))?)$/.test(hl)) map.externalId = h;
    if (!map.amount     && /^(amount|gift.?amount|donation.?amount|gift|giving|sum)$/.test(hl)) {
      if (sample.some(r => !isNaN(parseFloat(String(r[h]||"").replace(/^[A-Za-z]{3}\s+/,"").replace(/[$,]/g,""))))) map.amount = h;
    }
    if (!map.date     && /^(date|gift.?date|donation.?date|when)$/.test(hl))           map.date     = h;
    // A.7 — TYPE IS THE GIFT TYPE. A payment method is HOW the money moved and
    // has its own column below; conflating them is what put "Venmo" and "DAF"
    // in the gift-type field on every imported gift.
    if (!map.type     && /^(gift.?type|type|transaction.?type)$/.test(hl))             map.type     = h;
    if (!map.paymentMethod && /^(payment.?method|payment.?type|pay.?method|method|payment|tender(.?type)?)$/.test(hl)) map.paymentMethod = h;
    // A.7 — Fund and Designation are the same standard field (the workbook
    // mapper's STANDARD_GIFT_FIELDS aliases, verbatim).
    if (!map.fund     && T(/^(fund|fund.?name|designation|fund designation|restriction|purpose|allocation)$/)) map.fund = h;
    if (!map.campaign && /^(campaign|appeal|appeal.?code|solicitation)$/.test(hl))     map.campaign = h;
    if (!map.donorType && /^(donor.?type|constituent.?type|record.?type|entity.?type)$/.test(hl)) map.donorType = h;
    if (!map.wealthScore    && WEALTH_SCORE_HDR.test(hl))    map.wealthScore = h;   // WEALTH-1
    if (!map.wealthRating   && WEALTH_HDR.rating.test(hl))   map.wealthRating = h;
    if (!map.wealthCapacity && WEALTH_HDR.capacity.test(hl)) map.wealthCapacity = h;
    if (!map.wealthDate     && WEALTH_HDR.date.test(hl))     map.wealthDate = h;
    if (!map.birthday       && BIRTHDAY_HDR.test(hl))        map.birthday = h;
    if (!map.aboutThem      && /^about(.?them)?$/.test(hl))   map.aboutThem = h;   // DATES-1
    if (!map.notes    && /^(notes?|memo|comments?|background)$/.test(hl))              map.notes    = h;
    if (!map.phone    && T(/^(phone|phone.?number|telephone|mobile|cell)$/))     map.phone    = h;
    if (!map.address  && T(/^(address|street(.?address)?|address.?1|address line 1|mailing.?address)$/)) map.address = h;
    if (!map.city     && /^city$/.test(hl))                                            map.city     = h;
    if (!map.state    && T(/^(state|province|st)$/))                                map.state    = h;
    if (!map.zip      && /^(zip(.?code)?|postal(.?code)?)$/.test(hl))                  map.zip      = h;
    if (!map.owner)   map.owner = detectOwnerColumn([h]) ? h : map.owner;
    // BUILD-99 Part 6 — the proposal columns ARE claimed by header, unlike the
    // BUILD-98 extras below, and the difference is what the column means if we
    // get it wrong. A mis-read "Matching Employer" writes promised money onto a
    // gift; a mis-read "Ask Amount" writes a proposal, which is a row an officer
    // reads and can delete. The regexes are ANCHORED and every one of them says
    // ASK, PROPOSAL, OPPORTUNITY or SOLICITATION — a bare "Amount" is never one.
    if (!map.proposalAmount && /^(ask(.?amount)?|proposal.?(amount|ask)|opportunity.?amount|solicitation.?amount|amount.?(asked|requested)|requested.?amount|target.?(ask|amount))$/.test(hl)) map.proposalAmount = h;
    if (!map.proposalPurpose && /^(ask(.?(name|purpose|for))|proposal(.?(name|purpose|title))?|opportunity(.?name)?|solicitation(.?name)?)$/.test(hl)) map.proposalPurpose = h;
    if (!map.proposalStage && /^(ask.?stage|proposal.?(stage|status)|opportunity.?stage|solicitation.?(stage|status)|stage.?name)$/.test(hl)) map.proposalStage = h;
    if (!map.proposalCloseDate && /^(expected.?close(.?date)?|close.?date|ask.?date|proposal.?(date|due)|decision.?(date|expected)|anticipated.?close)$/.test(hl)) map.proposalCloseDate = h;
    if (!map.proposalProbability && /^(probability|likelihood|confidence|probability.?\(?%?\)?|win.?probability)$/.test(hl)) map.proposalProbability = h;
    // BUILD-98 (switch) Part 1 — softCreditName / softCreditAmount /
    // tributeName / tributeType / tributeNotify / matchEmployer are TARGETS a
    // person chooses, and are deliberately NOT claimed by header here. A real
    // export's "Matching Employer" is usually a fact about the DONOR (their
    // employer has a programme), not a promise that THIS gift will be matched;
    // auto-mapping it would write an expected-match pledge — promised money —
    // on every one of their gifts. "Soft Credit To" on a donor file is likewise
    // a note, and the BUILD-78 golden file (tests/fixtures/build78) pins it as
    // text that creates nobody. Presets that KNOW the column (NPSP's API names)
    // map it; the generic mapper offers it and asks.
  }
  // A.7 — the old "Fund maps to campaign if no campaign column exists" fallback
  // is GONE. Fund has a home of its own now, and a fund is not an appeal.
  return map;
}
