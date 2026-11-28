// IMPORT-14 item 6 · A FILE NEVER INVENTS FUNDS.
// Round 2 (27 Nov): Fran's $300 to "Fund That Does Not Exist 2099" landed and
// the fund was silently created as a real fund; the one reader made a fund for
// every name it didn't know. Now a fund name the org doesn't have is listed in
// the preview ("2 funds aren't in Steward yet: …"), each with "Create it" or
// "Put these gifts in…" (a close existing name suggested: Buidling → Building),
// and Import waits until every one is answered. Nothing is created unasked.
//
// A name the org has is its fund: an active fund's name, else a merged fund's
// name kept as its keeper's alias (FUND-merge), compared trimmed and in lower
// case. The preview and the commit read the same index, so what the question
// lists is exactly what the write would have to create.
// Answers ride the commit as answers.newFunds = { "<name lower>": "create" | "<fund id>" },
// or answers.newFunds = "create" for every name the preview listed ("Create all N").
// Funds a run creates stay in summary_json.fundsCreated, and Undo removes them
// (server/imports/undo.js) when no gift outside the run uses them.

const key = name => String(name || "").trim().replace(/\s+/g, " ").toLowerCase();
const loose = name => key(name).replace(/[^a-z0-9 ]/g, "").replace(/\b(fund|funds)\b/g, "").replace(/\s+/g, " ").trim();

// Optimal string alignment distance: a swapped pair of letters is one edit ("Buidling").
function editDistance(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  const d = Array.from({ length: m + 1 }, (_, i) => { const r = new Array(n + 1).fill(0); r[0] = i; return r; });
  for (let j = 0; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) {
    const c = a[i - 1] === b[j - 1] ? 0 : 1;
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[m][n];
}

// The org's fund closest to a name it doesn't have, or null. Close is a spelling
// slip: at most 2 edits, and no more than a quarter of the name, "fund" aside.
function closestFund(name, funds) {
  const a = loose(name);
  if (a.length < 3) return null;
  let best = null;
  for (const f of funds) {
    const b = loose(f.name);
    if (!b) continue;
    const dist = editDistance(a, b);
    const cap = Math.min(2, Math.floor(Math.max(a.length, b.length) / 4));
    if (dist <= cap && (!best || dist < best.dist)) best = { id: f.id, name: f.name, dist };
  }
  return best ? { id: best.id, name: best.name } : null;
}

// The org's funds, read once: name (and a merged fund's alias) -> active fund.
async function orgFundIndex(query, orgId) {
  const rows = await query("SELECT id, name, aliases FROM fin_funds WHERE org_id=? AND retired_at IS NULL ORDER BY created_at ASC NULLS LAST, id", [orgId]);
  const byName = new Map(), byAlias = new Map();
  for (const r of rows) {
    if (!byName.has(key(r.name))) byName.set(key(r.name), r.id);
    let al = r.aliases;
    if (typeof al === "string") { try { al = JSON.parse(al); } catch { al = []; } }
    for (const x of Array.isArray(al) ? al : []) if (key(x) && !byAlias.has(key(x))) byAlias.set(key(x), r.id);
  }
  const ids = new Set(rows.map(r => r.id));
  return { funds: rows.map(r => ({ id: r.id, name: r.name })), has: id => ids.has(id), idOf: name => byName.get(key(name)) || byAlias.get(key(name)) || null };
}

const money = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Pure: the question for a plan's gifts against the org's fund index.
// IMPORT-14 (IMPORT-5 holds): a file a known system's export shape claims names that system's own funds, so each is
// created unless she puts its gifts elsewhere: shown, defaulted, never holding Import ("the pair imports with no
// question"). A plain file's fund (round 2: "Fund That Does Not Exist 2099", "Buidling Fund") still waits for her.
const picksOf = (answers, known = false) => {
  const p = answers && answers.newFunds;
  if (p === "create") return new Proxy({}, { get: () => "create" });
  const mine = p && typeof p === "object" ? p : {};
  return known ? new Proxy(mine, { get: (o, k) => (typeof k === "string" && o[k]) || "create" }) : mine;
};
function newFundsQuestion(rows, idx, answers = {}, { known = null } = {}) {
  const picks = picksOf(answers, !!known);
  const missing = new Map();
  for (const g of rows) {
    const nm = String(g.fund || "").trim();
    if (!nm || g.alreadyHere || idx.idOf(nm)) continue;
    const k = key(nm);
    const cur = missing.get(k) || { key: k, name: nm.replace(/\s+/g, " "), gifts: 0, cents: 0 };
    cur.gifts++; cur.cents += g.cents || 0;
    missing.set(k, cur);
  }
  if (!missing.size) return null;
  const funds = [...missing.values()].map(f => {
    const pick = picks[f.key];
    const answer = pick === "create" || (pick && idx.has(pick)) ? pick : null;
    return { ...f, suggest: closestFund(f.name, idx.funds), answer };
  });
  const open = funds.filter(f => !f.answer).length;
  const n = funds.length;
  return {
    id: "newFunds", kind: "newFunds", optional: open === 0, count: n, open,
    text: `${n === 1 ? "1 fund isn't" : `${n} funds aren't`} in Steward yet: ${funds.map(f => f.name).join(", ")}.`,
    hint: known ? `${known.sentence || "Read as a known system's export."} Importing creates ${n === 1 ? "it" : "them"} as ${n === 1 ? "a fund" : "funds"}, unless you put ${n === 1 ? "its" : "their"} gifts in a fund you already have.`
      : "Nothing is created until you say so. Create each one, or put its gifts in a fund you already have.",
    ...(known ? { default: "create", fromKnownSystem: true } : {}),
    funds: funds.map(f => ({ ...f, sentence: `${f.gifts.toLocaleString("en-US")} ${f.gifts === 1 ? "gift" : "gifts"}, ${money(f.cents)}` })),
    orgFunds: idx.funds,
  };
}

// The preview: pushes the question onto u.questions when the file names funds the org doesn't have.
async function askNewFunds({ query }, { orgId, u, answers }) {
  const idx = await orgFundIndex(query, orgId);
  const q = newFundsQuestion([...(u.gifts || []), ...(u.pledges || [])], idx, answers, { known: u.knownShape || null });
  if (q) u.questions.push(q);
  return q;
}

// The commit: name -> fund id. A name the org has is its fund; a new name is
// created only when she said "create", or goes to the fund she picked. A name
// she didn't answer is never created (the gate stops the commit first; this
// refuses rather than invent one if it is ever reached).
async function fundResolver({ query, run, newId }, { orgId, answers, summary, known = false }) {
  const idx = await orgFundIndex(query, orgId);
  const picks = picksOf(answers, known);
  const made = new Map();
  return async name => {
    const nm = String(name || "").trim().replace(/\s+/g, " ");
    if (!nm) return null;
    const have = idx.idOf(nm);
    if (have) return have;
    const k = key(nm), pick = picks[k];
    if (pick && pick !== "create" && idx.has(pick)) return pick;
    if (pick !== "create") { const e = new Error(`The fund "${nm}" isn't in Steward yet, and nobody said to create it.`); e.status = 409; e.code = "fund_unanswered"; throw e; }
    if (made.has(k)) return made.get(k);
    const id = newId("fund");
    await run("INSERT INTO fin_funds (id,org_id,name,restricted,description) VALUES (?,?,?,false,'Created by an import')", [id, orgId, nm.slice(0, 120)]);
    summary.fundsCreated.push(id);
    made.set(k, id);
    return id;
  };
}

module.exports = { askNewFunds, fundResolver, newFundsQuestion, closestFund, editDistance, orgFundIndex };
