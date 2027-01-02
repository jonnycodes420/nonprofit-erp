// tests/lib/keptAnswers.js · FIX-232, run by tests/access4-roles.test.js as §7.
//
// An answer is shown only to somebody the page would show it to, then and later. Every question whose answer comes from
// the Major Gifts pages is asked by an admin, by staff with the permission, and by staff and a viewer without it; then
// what the admin was told is read back through every place Steward keeps an answer.
//
// THE KINDS COME FROM THE CODE: §7a finds every file that answers and reads one of those pages. One that isn't in ASKS is
// red until somebody writes down the question it answers, so a new reader is checked without anybody remembering.
//
// Watched go red: the permission not kept with a line → 7b, 7c; planOpen always yes → 7d.
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const NAMES = ["Hyla Zzlarkmoor", "Marta Zzchenoweth"];
// file → the questions it answers. `none`: it reads a page but answers nothing by itself, and why.
const ASKS = {
  "server/atlas/briefTopics.js": ["Brief me on major gifts"],
  "server/atlas/groupAsk.js": ["Put everyone on my Top 100 in the Zzspring note journey"],
  "server/majorGifts/top100Atlas.js": ["Who on my Top 100 hasn't been touched in 60 days?", "Make a plan of care for #1"],
  "server/ai/why.js": ["Who could give more?", "Who should I ask for more this week?"],
  "server/atlas/inContext/screen.js": { none: "a figure on the screen she is looking at, which is the Major Gifts page itself" },
};

async function run({ ok, q, api, ORG, U, tok, PERSON, isMajor }) {
  // ── 7a · THE KINDS ────────────────────────────────────────────────────────
  const files = ["server/atlas", "server/ai", "server/majorGifts/top100Atlas.js", "routes/atlas.js", "routes/atlasMore.js"].flatMap(f => {
    const at = path.join(ROOT, f), walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : /\.js$/.test(e.name) ? [path.join(d, e.name)] : []);
    return fs.statSync(at).isDirectory() ? walk(at) : [at];
  });
  const readsOne = src => [...src.matchAll(/["'`](\/[a-z0-9:$][^"'`?\s]*)/gi)].some(m => isMajor(m[1].replace(/\$\{[^}]*\}?/g, ":id"))) || /took(\(req, |: \[)"majorGifts"/.test(src);
  const readers = files.filter(f => readsOne(fs.readFileSync(f, "utf8").replace(/^\s*\/\/.*$/gm, ""))).map(f => path.relative(ROOT, f)).sort();
  ok(`§7a every file that answers from a Major Gifts page says which question it answers (${readers.length})`, readers.length >= 4 && readers.every(f => ASKS[f]), readers.filter(f => !ASKS[f]));
  const RESTRICTED = (await import("../../shared/whyShape.js")).QUESTIONS.filter(x => x.restricted).map(x => x.ask());
  const questions = [...new Set([...readers.flatMap(f => (Array.isArray(ASKS[f]) ? ASKS[f] : [])), ...RESTRICTED])];

  // ── the fixture ───────────────────────────────────────────────────────────
  await q(`UPDATE orgs SET top100_enabled=true, wealth_scores_team=false WHERE id=$1`, [ORG]);
  await q(`INSERT INTO portfolio_lists (id,org_id,name,created_by,created_by_name) VALUES ('pfl_acc4k',$1,'Top 100','system:test','test')`, [ORG]);
  await q(`INSERT INTO portfolio_members (id,org_id,list_id,donor_id,rank,created_by,created_by_name) VALUES ('pfm_acc4k_1',$1,'pfl_acc4k',$2,1,'system:test','test'), ('pfm_acc4k_2',$1,'pfl_acc4k','d_acc4r_marta',2,'system:test','test')`, [ORG, PERSON]);
  await q(`INSERT INTO cultivation_templates (id,org_id,name,steps,trigger_key,journey_enabled,ever_enabled,priority,created_by,created_by_name) VALUES ('ct_acc4k',$1,'Zzspring note','[{"type":"follow_up","label":"Call","offsetDays":0}]','by_hand',true,true,20,'system:test','test')`, [ORG]);
  await q(`INSERT INTO screening_results (id,org_id,donor_id,provider,screened_on,capacity_low_cents,capacity_high_cents,created_by,created_by_name) VALUES ('sr_acc4k',$1,$2,'Testscreen',CURRENT_DATE,98765400,123456700,'system:test','test')`, [ORG, PERSON]);
  const started = async () => (await q(`SELECT COUNT(*)::int AS n FROM cultivation_plans WHERE org_id=$1`, [ORG]))[0].n;
  const ask = async (who, text, more = {}) => { const r = await api("POST", "/atlas", tok[who], { text, ...more }); return (r.body && r.body.request) || { lines: [], status: r.status }; };
  const tick = (who, on) => q(`UPDATE users SET can_major_gifts=$2 WHERE id=$1`, [U[who][0], on]);
  const marks = async id => { const [m] = await q(`SELECT read->'took' AS took FROM voice_memos WHERE id=$1`, [id]); return (m && m.took) || {}; };
  const words = rq => (rq.lines || []).map(l => l.line).join(" | ");

  // ── 7b · ASKED, AND 7c · READ LATER ───────────────────────────────────────
  const unmarked = [], told = [], kept = [], lost = [], plans = [];
  for (const text of questions) {
    const a = await ask("admin", text), took = await marks(a.id);
    let closed = (a.lines || []).filter(l => /majorGifts/.test(took[l.id] || ""));
    if (!closed.length) { unmarked.push([text, words(a).slice(0, 200), took]); closed = (a.lines || []).slice(-1); }
    const open = (a.lines || []).filter(l => !closed.includes(l));
    if (a.groupPlan) plans.push(a);
    const secret = t => closed.some(l => t.includes(l.line)) || closed.some(l => t.includes(l.id));
    for (const who of ["staff", "viewer"]) {
      const own = await ask(who, text), said = JSON.stringify(own);
      if (secret(said) || own.groupPlan || (!open.length && NAMES.some(n => said.includes(n))) || !(own.lines || []).length) told.push([who, text, words(own).slice(0, 200)]);
      const reads = [["bell", "/atlas/activity"], ["request", `/atlas/${a.id}`], ["conversation", "/atlas/conversation"], ["notes", "/atlas/notes?place=home"], ["notes", "/atlas/notes?place=top100"], ...closed.map(l => ["list", `/atlas/actions/${l.id}/list`]), ...closed.map(l => ["Donors", `/donors?fromAtlas=${l.id}`])];
      for (const [k, p] of reads) { const r = await api("GET", p, tok[who]); if (secret(r.text || "") || (k === "list" && r.status !== 404) || (k === "Donors" && r.body && r.body.total) || r.status >= 500) kept.push([who, text, k, r.status]); }
      const one = await api("GET", `/atlas/${a.id}`, tok[who]);
      const memo = await api("GET", `/voice/memos/${a.id}`, tok[who]), memos = await api("GET", "/voice/memos", tok[who]);
      if (memo.status !== (open.length ? 200 : 404) || memos.status !== 200 || memos.text.includes(a.id) !== open.length > 0) kept.push([who, text, "the notes list", memo.status, memos.status, open.length]);
      if (open.length ? one.status !== 200 || !open.every(l => one.text.includes(l.id)) : one.status !== 404) kept.push([who, text, "the request", one.status, open.length]);
      for (const l of closed) { const g = await api("POST", `/atlas/actions/${l.id}/group`, tok[who], {}); if (g.status < 400) kept.push([who, text, "saved as a group", g.status]); }
      const later = JSON.stringify(await ask(who, "tell me more", { followsId: a.id }));
      if (secret(later) || (!open.length && NAMES.some(n => later.includes(n)))) kept.push([who, text, "a follow-up"]);
    }
    const mg = await api("GET", `/atlas/${a.id}`, tok.staffMG), bell = await api("GET", "/atlas/activity", tok.staffMG);
    if ((await api("GET", `/voice/memos/${a.id}`, tok.staffMG)).status !== 200 || !(await api("GET", "/voice/memos", tok.staffMG)).text.includes(a.id)) lost.push([text, "the notes list"]);
    // FIX-324: a finished answer is read in its own window, so the bell lists the other closed lines and no such answer.
    const read = l => l.kind === "answer" && l.state === "done" && !l.undoable, news = closed.filter(l => !read(l));
    if (mg.status !== 200 || !closed.every(l => mg.text.includes(l.id)) || (news.length && !news.some(l => bell.text.includes(l.id))) || closed.filter(read).some(l => bell.text.includes(l.id))) lost.push([text, mg.status]);
  }
  ok(`§7b each of the ${questions.length} answers says what it took to read (the control)`, questions.length >= 6 && !unmarked.length, unmarked);
  ok("§7b asked by staff or a viewer without the permission, each says who it is for and names nobody", !told.length, told);
  ok("§7c an admin's answer is closed to them everywhere it is kept, and its other lines stay", !kept.length, kept.slice(0, 20));
  ok("§7c and open to staff who have the permission", !lost.length, lost);
  const line = await api("POST", "/why/ask", tok.staff, { question: "Who could give more?" }).catch(() => ({}));
  ok("§7b the question about giving more is answered with who it is for", /Major Gifts page, which is for admins and staff with the Major gifts permission/.test(words(await ask("staff", "Who could give more?"))) && !NAMES.some(n => String(line.text || "").includes(n)));

  // ── 7d · DO IT, ASKED AGAIN FOR WHOEVER PRESSES IT ────────────────────────
  const plan = plans[0], had = await started();
  const press = plan ? [await api("POST", `/atlas/${plan.id}/group`, tok.staff, {}), await api("POST", `/atlas/${plan.id}/group`, tok.viewer, {})] : [];
  ok("§7d a plan made from the Top 100 can't be started without the permission", press.length === 2 && press.every(r => r.status >= 400 && !NAMES.some(n => (r.text || "").includes(n))) && await started() === had, [press.map(r => [r.status, r.body]), had, await started()]);
  const mine = await ask("staffMG", "Put everyone on my Top 100 in the Zzspring note journey");
  await tick("staffMG", false);
  const gone = await api("POST", `/atlas/${mine.id}/group`, tok.staffMG, {}), conv = await api("GET", "/atlas/conversation", tok.staffMG), mineNow = await api("GET", `/atlas/${mine.id}`, tok.staffMG);
  ok("§7d nor by somebody who no longer has it, and their conversation starts empty", !!mine.groupPlan && gone.status >= 400 && await started() === had && conv.status === 200 && !(conv.body.requests || []).length && mineNow.status === 404, [gone.status, conv.body && (conv.body.requests || []).length, mineNow.status]);
  await tick("staffMG", true);
  ok("§7d given back, it is there", (await api("GET", `/atlas/${mine.id}`, tok.staffMG)).status === 200);
  const go = await api("POST", `/atlas/${mine.id}/group`, tok.staffMG, {});
  ok("§7d and starts everybody on it", go.status < 300 && await started() === had + 2, [go.status, await started()]);

  // ── 7e · KEPT BEFORE LINES SAID WHAT THEY TOOK; WEALTH SCORES ─────────────
  const memo = async (id, took, lines) => {
    await q(`INSERT INTO voice_memos (id,org_id,text,source,status,donor_ids,read,created_by,created_by_name) VALUES ($1,$2,'zz earlier','atlas','done','[]',$3,$4,'Acc4 admin')`, [id, ORG, JSON.stringify({ atlas: {}, ...(took ? { took } : {}) }), U.admin[0]]);
    for (const [aid, kind] of lines) await q(`INSERT INTO atlas_actions (id,org_id,request_id,kind,state,line,place,waits,undoable,actor_id,created_by,created_by_name) VALUES ($1,$2,$3,$4,'done',$5,'home',false,false,'system:atlas',$6,'Acc4 admin')`, [aid, ORG, id, kind, "zz " + aid, U.admin[0]]);
  };
  await memo("vm_acc4k_old", null, [["aa_acc4k_oldanswer", "answer"], ["aa_acc4k_oldnote", "note"]]);
  await memo("vm_acc4k_wealth", { aa_acc4k_wealth: "wealth" }, [["aa_acc4k_wealth", "answer"]]);
  const bells = async who => (await api("GET", "/atlas/activity", tok[who])).text || "";
  // FIX-324: the bell leaves finished answers out for everybody, so who may read one is asked of the request itself.
  const reads = async (who, id) => (await api("GET", `/atlas/${id}`, tok[who])).text || "";
  const WHO = ["staff", "viewer", "admin", "staffMG"];
  const bell = [], old = [], wealthy = [];
  for (const w of WHO) { bell.push(await bells(w)); old.push(await reads(w, "vm_acc4k_old")); wealthy.push(await reads(w, "vm_acc4k_wealth")); }
  ok("§7e a colleague's earlier answers are left out, and what was done still shows", bell.every(b => !b.includes("aa_acc4k_oldanswer")) && bell.slice(0, 2).every(b => b.includes("aa_acc4k_oldnote")) && old.slice(0, 2).every(t => !t.includes("aa_acc4k_oldanswer")) && old.slice(2).every(t => t.includes("aa_acc4k_oldanswer")));
  const wOff = wealthy.map(t => t.includes("aa_acc4k_wealth"));
  await q(`UPDATE orgs SET wealth_scores_team=true WHERE id=$1`, [ORG]);
  const wOn = [await reads("staff", "vm_acc4k_wealth"), await reads("viewer", "vm_acc4k_wealth")].map(t => t.includes("aa_acc4k_wealth"));
  await q(`UPDATE orgs SET wealth_scores_team=false WHERE id=$1`, [ORG]);
  ok("§7e an answer that read a Wealth Score follows the Wealth Score's own switch", wOff.join() === "false,false,true,true" && wOn.join() === "true,true", { wOff, wOn });
}
async function wipe(q, ORG) {
  for (const t of ["cultivation_plans", "cultivation_templates", "screening_results", "care_plans", "portfolio_members", "portfolio_lists"]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
}
module.exports = { run, wipe };
