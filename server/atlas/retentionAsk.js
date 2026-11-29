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
// With no rate yet, the reason the figure itself gives (too little history)
// and the two counts it is made of.
"use strict";

const SHAPES = [
  /^(?:what(?:'s| is| was) )?(?:our |the )?(?:donor |overall )?retention(?: rate)?(?: (?:this|so far this) (?:fiscal )?year)?(?: so far)?$/,
  /^how (?:is|'s|are) (?:our |the )?(?:donor )?retention(?: rate)?(?: doing| looking)?$/,
  /^how many (?:donors|people|givers) (?:did we|have we) (?:retain|retained|keep|kept)(?: this (?:fiscal )?year)?$/,
  /^(?:what share|how many) of last (?:fiscal )?year's (?:donors|givers) (?:gave|have given) again(?: this (?:fiscal )?year)?$/,
];
const norm = t => String(t || "").toLowerCase().replace(/[’‘`]/g, "'").replace(/\b(what|how)'s\b/g, "$1 is").replace(/[?!.]+\s*$/, "").replace(/\s+/g, " ").trim();

function read(text) {
  const t = norm(text);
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
  const v = rate.body.value;
  const pct = v == null ? null : Number(v) <= 1 ? Math.round(Number(v) * 1000) / 10 : Math.round(Number(v) * 10) / 10;
  const line = pct == null
    ? `Retention has no rate yet. ${String(rate.body.blank || "").trim()} Counted so far: ${counts}.`
    : `Retention is ${pct}%: ${counts}. ${rate.body.sentence || ""}`.trim();
  return { line: line.replace(/\s+/g, " ").replace(/\.\./g, "."), link: { tab: "reports" },
    answer: { type: "figure", topic: "retention", parts: [
      { label: `Gave in ${lastName.replace(/ \(.*$/, "")}`, count: n, source: { key: "retention-prior", params: {} } },
      { label: `Gave again in ${curName.replace(/ \(.*$/, "")}`, count: m, source: { key: "retention-retained", params: {} } }], period: { last: { from: last.start, to: last.end }, current: { from: cur.start, to: cur.to } } } };
}

module.exports = { read, run };
