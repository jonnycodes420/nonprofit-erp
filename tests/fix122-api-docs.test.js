// tests/fix122-api-docs.test.js — FIX-122. THE DEVELOPER PAGE SAYS WHAT THE SERVER DOES.
//
//     EVERY REQUEST ON /developers EXISTS, NEEDS THE PERMISSION THE PAGE NAMES,
//     AND EVERY EXAMPLE WORKS AS PRINTED.
//
// It guards donor data: somebody copies these examples into their own form, and a wrong one
// sends a person's gifts to the wrong place, or nowhere.
//
//   §1  shared/apiDocs.js and the server's /api/v1 routes name the same requests and permissions,
//       and the fields the page lists are the fields the route reads
//   §2  every printed command is run by bash and curl, letter for letter but the address, the key and
//       the ids, with a key that holds only the permission the page names; the answer is the
//       printed one, field for field
//   §3  a key holding every OTHER permission is refused, and the refusal names the one the page names
//   §4  the sentences that make a promise: created false, duplicate true, 50 and 100, the refusals
//
// HOW IT GOES RED: drop /funds from the data file; rename a field in an example; change a
// requireScope() on the server; add a field to a route and not to the page.
//
// Standard scratch stack (tests/README.md).

const bcrypt = require("bcryptjs");
const { execFileSync } = require("child_process");
const { readSource } = require("../scripts/lib/readSource");
const { BASE, ok, summary, login, api, q, closeDb } = require("./helpers");

const ORG = "org_fix122", EMAIL = "admin@fix122.local";

async function purge() {
  const rows = await q(`SELECT DISTINCT tc.table_name AS t FROM information_schema.table_constraints tc
      JOIN information_schema.constraint_column_usage ccu ON tc.constraint_name = ccu.constraint_name
     WHERE tc.constraint_type='FOREIGN KEY' AND ccu.table_name='orgs'`);
  for (let pass = 0; pass < 4; pass++)
    for (const { t } of rows) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
  await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).catch(() => {});
}

// The server's own list: "GET /people" → { scope, body: [fields it reads] }.
function serverRoutes() {
  const src = readSource("server.js");
  const at = [...src.matchAll(/^app\.(get|post|put|patch|delete)\("\/api\/v1(\/[^"]*)"([^\n]*)/gm)];
  return Object.fromEntries(at.map(m => {
    const end = src.indexOf("\n}));", m.index);
    const text = src.slice(m.index, end < 0 ? undefined : end);
    return [m[1].toUpperCase() + " " + m[2], {
      scope: (m[3].match(/requireScope\("([^"]+)"[,)]/) || [])[1] || null,
      body: [...new Set([...text.matchAll(/req\.body\?\.(\w+)/g)].map(x => x[1]))].sort(),
      paged: /apiPage\(/.test(text),
    }];
  }));
}

// Runs a printed command. Only what the reader fills in is filled in: the address, the key, an id.
function runPrinted(text, key, ids, origin) {
  let cmd = text.split(origin).join(BASE);
  for (const [from, to] of Object.entries(ids)) cmd = cmd.split(from).join(to);
  const out = execFileSync("bash", ["-c", `curl() { command curl -sS -w '\\n%{http_code}' "$@"; }\n${cmd}`],
    { encoding: "utf8", env: { PATH: process.env.PATH, STEWARD_KEY: key, no_proxy: "*", NO_PROXY: "*" } });
  const cut = out.lastIndexOf("\n");
  let body = out.slice(0, cut); try { body = JSON.parse(body); } catch { /* reported as text */ }
  return { status: Number(out.slice(cut + 1)), body };
}

// Ids and times differ on every run; everything else must be the printed answer.
const same = v => JSON.stringify(v, (k, x) =>
  typeof x === "string" && /^(id|personId)$/.test(k) ? x.split("_")[0] + "_ID"
    : k === "createdAt" && !Number.isNaN(Date.parse(x)) ? "TIME" : x);

(async () => {
  const D = await import("../shared/apiDocs.js");
  const S = await import("../shared/apiScopes.js");
  await purge();
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan) VALUES ($1,'Riverside Food Pantry','fix122-pantry',1,'active','team')`, [ORG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_fix122',$1,$2,$3,'Admin','admin')`, [ORG, EMAIL, bcrypt.hashSync("loadtest1234", 10)]);
  const tok = await login(EMAIL);
  const makeKey = async (name, scopes) => {
    const r = await api("POST", "/api-keys", tok, { name, scopes });
    if (r.status !== 200) throw new Error(`key create failed: ${r.status} ${r.text}`);
    return r.body.key;
  };

  // ── §1 · THE SAME REQUESTS ──────────────────────────────────────────────
  const routes = serverRoutes();
  const docs = Object.fromEntries(D.REQUESTS.flatMap(r => r.paths.map(p => [`${r.method} ${p}`, r])));
  ok("§1 the server's list was found", Object.keys(routes).length >= 8, Object.keys(routes));
  ok("§1 every /api/v1 route is on the page", Object.keys(routes).every(k => docs[k]), Object.keys(routes).filter(k => !docs[k]));
  ok("§1 every request on the page is a route", Object.keys(docs).every(k => routes[k]), Object.keys(docs).filter(k => !routes[k]));
  const both = Object.keys(docs).filter(k => routes[k]);
  const wrong = both.filter(k => (docs[k].scope || null) !== routes[k].scope);
  ok("§1 every permission is the one the route asks for", !wrong.length, wrong.map(k => [k, docs[k].scope, routes[k].scope]));
  const fieldsOff = both.filter(k => k.startsWith("POST")).map(k => [k, (docs[k].fields || []).flatMap(f => f.names).sort(), routes[k].body])
    .filter(([, page, server]) => JSON.stringify(page) !== JSON.stringify(server));
  ok("§1 the fields the page lists are the fields the route reads", !fieldsOff.length, fieldsOff);
  const listed = D.PERMISSIONS.map(p => p.key), used = [...new Set(Object.values(routes).map(r => r.scope).filter(Boolean))];
  ok("§1 the permissions table is every permission a route uses", JSON.stringify([...listed].sort()) === JSON.stringify([...used].sort()), { listed, used });
  ok("§1 …and every permission no route uses is named as unused", JSON.stringify(D.UNUSED_PERMISSIONS) === JSON.stringify(S.SCOPE_KEYS.filter(k => !used.includes(k))), D.UNUSED_PERMISSIONS);

  // ── §2 · EVERY EXAMPLE, AS PRINTED ──────────────────────────────────────
  // In page order, but a write before the read that shows it.
  const order = [...D.REQUESTS.filter(r => r.method === "POST"), ...D.REQUESTS.filter(r => r.method === "GET")];
  const ids = {};
  for (const r of order) {
    const name = `${r.method} ${r.paths[0]}`;
    const key = r.scope ? await makeKey("Only " + r.scope, [r.scope]) : await makeKey(r.answer.body.key, r.answer.body.scopes);
    // A read the page shows only the answer to is asked for the way its other examples are written.
    const got = runPrinted(r.example ? r.example.text : D.curl(r.asks), key, ids, D.API_ORIGIN);
    if (r.example) ok(`§2 ${name}: "${r.example.title}" answers ${r.example.status}`, got.status === r.example.status, got);
    if (r.method === "POST" && r.paths[0] === "/people" && got.body?.data) {
      ids[D.EXAMPLE_PERSON_ID] = got.body.data.id; ids.PERSON_ID = got.body.data.id;
    }
    if (r.answer) ok(`§2 ${name}: the answer is the printed one`, got.status === r.answer.status && same(got.body) === same(r.answer.body), { got, printed: r.answer.body });
  }
  const refused = runPrinted(D.curl(D.REFUSAL.asks), await makeKey("Refusal", ["write:gifts"]), ids, D.API_ORIGIN);
  ok("§2 the printed refusal is the one Steward gives", refused.status === D.REFUSAL.status && same(refused.body) === same(D.REFUSAL.body), refused);
  const [n] = await q(`SELECT (SELECT COUNT(*)::int FROM donors WHERE org_id=$1) people, (SELECT COUNT(*)::int FROM gifts WHERE org_id=$1) gifts, (SELECT COUNT(*)::int FROM interactions WHERE org_id=$1 AND type='call') calls`, [ORG]);
  ok("§2 the examples left one person, one gift and one call", n.people === 1 && n.gifts === 1 && n.calls === 1, n);

  // ── §3 · THE PERMISSION THE PAGE NAMES IS THE ONE THAT IS MISSING ───────
  for (const r of D.REQUESTS.filter(x => x.scope)) {
    const others = await makeKey("Not " + r.scope, S.SCOPE_KEYS.filter(k => k !== r.scope));
    const got = runPrinted(r.example ? r.example.text : D.curl(r.asks), others, ids, D.API_ORIGIN);
    ok(`§3 ${r.method} ${r.paths[0]} without ${r.scope} is a 403 that names it`, got.status === 403 && got.body.required === r.scope, got);
  }

  // ── §4 · THE PROMISES ───────────────────────────────────────────────────
  const post = p => D.REQUESTS.find(r => r.method === "POST" && r.paths[0] === p).example.text;
  const all = await makeKey("Everything", S.SCOPE_KEYS);
  const twice = runPrinted(post("/people"), all, ids, D.API_ORIGIN);
  ok("§4 the same email again answers 200 and created false, and makes nobody", twice.status === 200 && twice.body.created === false && twice.body.data.id === ids.PERSON_ID, twice);
  const again = runPrinted(post("/gifts"), all, ids, D.API_ORIGIN);
  const [g] = await q(`SELECT COUNT(*)::int n FROM gifts WHERE org_id=$1`, [ORG]);
  ok("§4 the same idempotencyKey again answers 200 and duplicate true, and records nothing", again.status === 200 && again.body.duplicate === true && /^g_/.test(again.body.data?.id || "") && g.n === 1, again);
  const L = D.LIMITS;
  const page = s => runPrinted(D.curl({ path: "/people" + s }), all, ids, D.API_ORIGIN).body.limit;
  const [plain, big] = [page(""), page("?limit=100000")];
  ok("§4 a page is the default and stops at the most the page says", plain === L.pageDefault && big === L.pageMax, { plain, big, L });
  const none = runPrinted(D.curl({ path: "/me" }), "stw_not_a_key_at_all_0000", ids, D.API_ORIGIN);
  const lost = runPrinted(D.curl({ path: "/people/d_nobody" }), all, ids, D.API_ORIGIN);
  ok("§4 a wrong key is a 401 and an unknown id a 404", none.status === 401 && lost.status === 404 && [401, 403, 404, 422].every(c => D.REFUSALS.some(r => r.code === c)), [none.status, lost.status]);
  const words = JSON.stringify(D.SECTIONS) + JSON.stringify(D.REQUESTS);
  ok("§4 the page prints no key and no real address, and has no em dash", !/stw_[A-Za-z0-9]/.test(words) && !/railway/i.test(words) && !/\u2014/.test(words));

  await purge();
  await closeDb();
  summary();
})().catch(e => { console.error(e); process.exit(1); });
