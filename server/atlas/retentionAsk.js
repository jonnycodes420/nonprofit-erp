// server/atlas/retentionAsk.js · ATLAS-13 item 1. RETENTION, SAID WITH ITS TWO YEARS.
//
// Staging (ebe3f14, the walker): "What's our retention rate?" answered
// "Retention is no figure yet: of everyone who gave last fiscal year, that
// share has given again this fiscal year." Ask's sentence put a blank where a
// number goes, never said why there was none, and named no year.
//
// Here, read in code: the `retention` figure (figureSources.js, the one
// Reports and Home read: computeRetentionRate over retained.js) and its two
// parts, each as the screen counts them, said with both fiscal years by name.
// With no rate yet, Home's own sentence: the two counts, and why there is no
// rate (FIX-92).
"use strict";

const SHAPES = [
  /^(?:what(?:'s| is| was) )?(?:our |the )?(?:donor |overall )?retention(?: rate)?(?: (?:this|so far this) (?:fiscal )?year)?(?: so far)?$/,
  /^how (?:is|'s|are) (?:our |the )?(?:donor )?retention(?: rate)?(?: doing| looking)?$/,
  /^how many (?:donors|people|givers) (?:did we|have we) (?:retain|retained|keep|kept)(?: this (?:fiscal )?year)?$/,
  /^(?:what share|how many) of last (?:fiscal )?year's (?:donors|givers) (?:gave|have given) again(?: this (?:fiscal )?year)?$/,
];
// ATLAS-15 item 6 (Jarvis, 2 Dec): "'Why did retention change this year?' is answered with invented figures: '60% this
// year against 13% a year ago' on a universe of 5 people, against the Home card's 5 of 16." The Why engine worked out
// a retention of its own. Now a question about retention changing is read here: the rate is the Home and Reports
// figure (`retention`) with its definition, the year before is the same rule a year earlier (`retention-window`), and
// under Home's own floor (retentionWords.js RETENTION_FLOOR) in either year Atlas says the group is too small to call a trend and gives the counts.
// Steward can't see why someone didn't give again, and says so.
const WHY = /^(?:why|how(?: come)?|what)\b.*\bretention\b.*\b(?:change[sd]?|changing|drop(?:ped|ping)?|fall(?:en|ing)?|fell|go(?:ne)? (?:down|up)|went (?:down|up)|rise|rose|risen|improve[sd]?|decline[sd]?|worse|better|lower|higher|down|up|different|differ)\b/;
// FIX-92 item 5: the floor is Home's, 20 givers (it was 10 here, so Atlas gave a percent where Home gave the counts).
const RW = require("../../shared/retentionWords.js");
const floor = () => RW.RETENTION_FLOOR.MIN_PRIOR_YEAR_DONORS;
const norm = t => String(t || "").toLowerCase().replace(/[’‘`]/g, "'").replace(/\b(what|how)'s\b/g, "$1 is").replace(/[?!.]+\s*$/, "").replace(/\s+/g, " ").trim();

function read(text) {
  const t = norm(text);
  if (t && WHY.test(t)) return { kind: "retention", why: true, words: String(text || "").trim() };
  return t && SHAPES.some(re => re.test(t)) ? { kind: "retention", words: String(text || "").trim() } : null;
}

async function run(st, { get, query, orgId }) {
  const [rate, prior, kept] = await Promise.all(["retention", "retention-prior", "retention-retained"].map(k => get(`/figures/${k}/rows?page=1&pageSize=1`)));
  if ([rate, prior, kept].some(r => !r || r.status >= 300 || !r.body)) return { line: "I couldn't read retention just now. Reports > Retention has it." };
  const [o] = await query("SELECT * FROM orgs WHERE id=?", [orgId]);
  const FY = require("../../shared/numbers/fiscalYear"), PW = require("./periodWords");
  const cur = FY.fiscalYearToDate(o || {}, 0), last = FY.fiscalYear(o || {}, -1);   // the years computeRetentionRate compares
  const lastName = PW.fiscalName({ from: last.start }), curName = PW.fiscalName({ from: cur.start });
  const n = Number(prior.body.value) || 0, m = Number(kept.body.value) || 0;
  const counts = `${m.toLocaleString("en-US")} of the ${n.toLocaleString("en-US")} ${n === 1 ? "person" : "people"} who gave in ${lastName} ${m === 1 ? "has" : "have"} given again in ${curName} so far (${PW.spanWords(cur.start, cur.to)})`;
  if (st.why) return whyChanged({ get, o: o || {}, FY, PW, n, m, cur, last, lastName, curName, rate });
  const pct = rate.body.value == null ? null : Number(rate.body.value);   // the figure is a whole percent already (FIX-92: 1 read as 100%)
  // FIX-92 item 5: Home's own words (shared/retentionWords.js), then the two years by name. No rate, no percent anywhere.
  const sm = Number(String(cur.start).slice(5, 7));
  const label = d => FY.yearStarting(Number(String(d).slice(0, 4)), sm).chartLabel;
  const said = RW.retentionCounts({ kept: m, prior: n, label: label(cur.start), prevLabel: label(last.start) });
  const line = !n ? `Retention has no rate yet. ${String(rate.body.blank || "").trim()} Counted so far: ${counts}.`
    : pct == null ? `Retention has no rate yet: ${said} ${RW.retentionFloorWhy(n)} Counted: ${counts}.`
    : `Retention is ${pct}%: ${said} ${rate.body.sentence || ""} Counted: ${counts}.`.trim();
  return { line: line.replace(/\s+/g, " ").replace(/\.\./g, "."), link: { tab: "reports" },
    answer: { type: "figure", topic: "retention", parts: [
      { label: `Gave in ${lastName.replace(/ \(.*$/, "")}`, count: n, source: { key: "retention-prior", params: {} } },
      { label: `Gave again in ${curName.replace(/ \(.*$/, "")}`, count: m, source: { key: "retention-retained", params: {} } }], period: { last: { from: last.start, to: last.end }, current: { from: cur.start, to: cur.to } } } };
}

// "Why did retention change?": this year's figure against the same rule a year earlier, both from the figure
// sources Reports reads, and never a rate when Home has none, or under the floor in either year.
async function whyChanged({ get, o, FY, PW, n, m, cur, last, lastName, curName, rate }) {
  const before = FY.fiscalYear(o, -2);
  const d = new Date(cur.to + "T12:00:00Z"); d.setUTCFullYear(d.getUTCFullYear() - 1);
  const aYearAgo = d.toISOString().slice(0, 10);
  const qs = `from1=${before.start}&to1=${before.end}&from0=${last.start}&to0=${aYearAgo}`;
  const [p1, k1] = await Promise.all(["retention-window-prior", "retention-window-kept"].map(k => get(`/figures/${k}/rows?${qs}&page=1&pageSize=1`)));
  const n1 = p1 && p1.status < 300 && p1.body ? Number(p1.body.value) || 0 : null;
  const m1 = k1 && k1.status < 300 && k1.body ? Number(k1.body.value) || 0 : null;
  const beforeName = PW.fiscalName({ from: before.start });
  const ppl = k => `${k.toLocaleString("en-US")} ${k === 1 ? "person" : "people"}`;
  const now = `${m.toLocaleString("en-US")} of the ${ppl(n)} who gave in ${lastName} ${m === 1 ? "has" : "have"} given again in ${curName} so far`;
  const then = n1 == null ? null : `a year earlier, ${m1.toLocaleString("en-US")} of the ${ppl(n1)} who gave in ${beforeName} had given again by ${PW.spanWords(last.start, aYearAgo).replace(/^.*?\bto\b\s*/, "") || aYearAgo}`;
  const cantSee = "Steward can't see why someone didn't give again; the people who didn't are on Reports > LYBUNT.";
  const parts = [
    { label: `Gave in ${lastName.replace(/ \(.*$/, "")}`, count: n, source: { key: "retention-prior", params: {} } },
    { label: `Gave again in ${curName.replace(/ \(.*$/, "")}`, count: m, source: { key: "retention-retained", params: {} } }];
  const answer = { type: "figure", topic: "retention", parts };
  const least = floor();
  if (rate.body.value == null || n < least || n1 == null || n1 < least) {
    return { line: `Retention: that group is too small to call a trend. ${now}${then ? `; ${then}` : ""}. Under ${least} people in either year, one person moves the rate by 5 points or more, so I won't state one. ${cantSee}`,
      link: { tab: "reports", report: "lybunt" }, answer };
  }
  const curPct = Number(rate.body.value), prevPct = RW.retentionPercent(m1, n1);   // both whole percents, as Home writes them
  const dir = curPct > prevPct ? "up from" : curPct < prevPct ? "down from" : "level with";
  return { line: `Retention is ${curPct}% so far this year, ${dir} ${prevPct}% at this point a year earlier: ${now}; ${then}. ${String(rate.body.sentence || "").trim()} ${cantSee}`.replace(/\s+/g, " ").replace(/\.\./g, "."),
    link: { tab: "reports", report: "lybunt" }, answer };
}

module.exports = { read, run };
