// scripts/lib/readSource.js — FIX-1: read a source file the way it read before
// the split.
//
// FIX-1 moved server.js's code into routes/<product>.js, App.jsx's tab lists
// into client/src/lib/tabRegistry.js and Donors.jsx into five files. Suites that
// assert on SOURCE TEXT ("the webhook verifies its signature", "no route writes
// without an actor", "this slice of the handler says X") must keep seeing the
// code they were written against, in the ORDER it was written — a comment
// stripped with one regex across the file, or a fixed-width window after a
// marker, reads different text if the pieces come back in a different order.
//
// readSource(rel) rebuilds that text from the LIVE files, never from a copy:
//   1. every file that holds a piece of `rel` (FILES below) is cut into its
//      top-level statements, each with the comments above it — the same cut
//      the split tool used, so a moved statement is byte-for-byte the text it
//      was in `rel`;
//   2. the lines the split ADDED are dropped: the app.use(...) router sites,
//      the mount() calls and imports that wire a module in, a module's header,
//      the ctx it reads and the bindings it mirrors; a moved require("../x") or
//      import("../x") is read back as the "./x" it was;
//   3. the pieces are laid out in their order before the split, from
//      splitOrder.json (a hash and a name per statement — an order, not a
//      copy). A statement edited since the split is found by its name; one
//      added since is placed right after the statement above it in its file.
// Until a file has been edited, readSource(rel) is byte-identical to `rel` as
// it was before the split (the split commits check exactly that).
//
// Only HOW a suite reads its source changed in FIX-1, never what it asserts.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = path.join(__dirname, "..", "..");

// A split screen's parts: every file in its folder under components/.
const partsIn = folder => {
  const dir = path.join(ROOT, "client", "src", "components", folder);
  try { return fs.readdirSync(dir).filter(f => /\.jsx?$/.test(f)).sort().map(f => `client/src/components/${folder}/` + f); } catch { return []; }
};
// PROFILE-3: the donor profile's parts, every file in components/profile/.
const PROFILE_PARTS = partsIn("profile");
// SCREENS-1: Settings' cards, the import wizard's steps and Home's later half.
const SETTINGS_PARTS = partsIn("settings");
const IMPORT_PARTS = partsIn("import");
const HOME_PARTS = partsIn("home");
// SPLIT-1: routes/crm.js's statements now live in server/<domain>/ modules,
// each one marked "SPLIT-1: moved VERBATIM" in its header. They are pieces of
// server.js the same way routes/crm.js was, found by that marker.
const markedParts = marker => {
  const out = [];
  const walk = d => {
    let es; try { es = fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }); } catch { return; }
    for (const e of es.sort((a, b) => a.name.localeCompare(b.name))) {
      const rel = d + "/" + e.name;
      if (e.isDirectory()) walk(rel);
      else if (e.name.endsWith(".js") && marker.test(fs.readFileSync(path.join(ROOT, rel), "utf8").slice(0, 2000))) out.push(rel);
    }
  };
  walk("server");
  return out;
};
const SPLIT1_PARTS = markedParts(/^\/\/ SPLIT-1: moved VERBATIM/m);
// SPLIT-3: routes/give.js's statements moved to server/give/ the same way, each
// file marked "SPLIT-3: moved VERBATIM from routes/give.js". Read as give.js.
const SPLIT3_PARTS = markedParts(/^\/\/ SPLIT-3: moved VERBATIM/m);
// SPLIT-4: routes/finance.js's statements move to server/finance/ the same way, each
// file marked "SPLIT-4: moved VERBATIM from routes/finance.js". Read as finance.js.
const SPLIT4_PARTS = markedParts(/^\/\/ SPLIT-4: moved VERBATIM/m);
// SPLIT-7: routes/webhooks.js's statements move to server/webhooks/ and routes/billing.js's
// to server/billing/, each file marked "SPLIT-7: moved VERBATIM from routes/<file>".
const SPLIT7_WEBHOOKS = markedParts(/^\/\/ SPLIT-7: moved VERBATIM from routes\/webhooks\.js/m);
const SPLIT7_BILLING = markedParts(/^\/\/ SPLIT-7: moved VERBATIM from routes\/billing\.js/m);
// A file split into modules, and the modules that now hold its pieces.
const GROUPS = { "routes/crm.js": SPLIT1_PARTS, "routes/give.js": SPLIT3_PARTS, "routes/finance.js": SPLIT4_PARTS,
  "routes/webhooks.js": SPLIT7_WEBHOOKS, "routes/billing.js": SPLIT7_BILLING };
const groupOf = rel => Object.keys(GROUPS).find(g => g === rel || GROUPS[g].includes(rel)) || null;
// Where each split file's pieces live now. Each split commit adds its files.
const FILES = {
  // FIX-9 — `routes/volunteerScheduling.js` and `routes/supporter.js` were
  // MISSING from this list, and the cost was not cosmetic. The route inventory
  // walks the live router for WHICH routes exist and reads this stitched
  // source for what guards each one; a file that is not here contributes
  // routes with `auth: []`, so tests/tenant-matrix.test.js classified all 36
  // of them as PUBLIC and skipped both the auth wall (§2) and the cross-tenant
  // probe (§3) on every one. Two whole route files, VOL-2's scheduling and
  // MEMBERS-2's supporter surface, were outside the security battery while
  // reading as covered. Found when FIX-9 added three group routes and §1
  // passed without probing them.
  "server.js": ["server.js", "routes/webhooks.js", "routes/billing.js", "routes/finance.js", "routes/volunteer.js", "routes/volunteerScheduling.js", "routes/supporter.js", "routes/agent.js", "routes/give.js", "routes/crm.js", "routes/jobs.js", "routes/email.js", ...SPLIT1_PARTS, ...SPLIT3_PARTS, ...SPLIT4_PARTS, ...SPLIT7_WEBHOOKS, ...SPLIT7_BILLING, "server/donors/deceased.js"],   // PEOPLE-1: mounted from relationships.js
  "client/src/App.jsx": ["client/src/App.jsx", "client/src/lib/tabRegistry.js"],
  "client/src/components/Donors.jsx": ["client/src/components/Donors.jsx", "client/src/components/donorShared.jsx",
    "client/src/components/DonorImport.jsx", ...IMPORT_PARTS, "client/src/components/DonorProfile.jsx", ...PROFILE_PARTS, "client/src/components/DonorDirectory.jsx"],
  // PROFILE-3 split DonorProfile.jsx into components/profile/; a suite that
  // reads the profile's source reads every part of it.
  "client/src/components/DonorProfile.jsx": ["client/src/components/DonorProfile.jsx", ...PROFILE_PARTS],
  // SCREENS-1 split these three the same way.
  "client/src/components/Settings.jsx": ["client/src/components/Settings.jsx", ...SETTINGS_PARTS],
  "client/src/components/DonorImport.jsx": ["client/src/components/DonorImport.jsx", ...IMPORT_PARTS],
  "client/src/components/Dashboard.jsx": ["client/src/components/Dashboard.jsx", ...HOME_PARTS],
};
const ORDER_FILE = path.join(__dirname, "splitOrder.json");
// SPLIT-2: db.js is split by concern under server/db/. Every moved block is
// marked "// SPLIT-2 db.js piece N" … "// SPLIT-2 end" and is db.js's own text
// (a relative require is written from its new folder and read back from the
// root). readSource("db.js") puts the pieces back in N order, which is db.js as
// it was before the split, plus whatever has been edited in place since.
const DB_PARTS = (() => {
  const out = [];
  const walk = d => {
    let es; try { es = fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }); } catch { return; }
    for (const e of es.sort((a, b) => a.name.localeCompare(b.name))) {
      const rel = d + "/" + e.name;
      if (e.isDirectory()) walk(rel); else if (e.name.endsWith(".js")) out.push(rel);
    }
  };
  walk("server/db");
  return out;
})();
FILES["db.js"] = ["db.js", ...DB_PARTS, "scripts/seed/boot-fixture.js"];   // ORG-1: the boot fixture's pieces moved to the seeds
// SPLIT-2: server.js's statements moved to server/boot/ the same way, marked
// "// SPLIT-2 server.js piece N". The wiring added inside a moved function (a
// write followed by " __share({ x });") is dropped, so the text is server.js's.
const SERVER_BOOT = (() => { try { return fs.readdirSync(path.join(ROOT, "server", "boot")).filter(f => f.endsWith(".js")).sort().map(f => "server/boot/" + f); } catch { return []; } })();
// FIX-173: a block that has moved on to a file with a name is still server.js text, found by the same marker.
const SERVER_MOVED = [...new Set(markedParts(/^\/\/ SPLIT-2: moved VERBATIM from server\.js/m))].filter(f => !SERVER_BOOT.includes(f));
SERVER_BOOT.push(...SERVER_MOVED);
FILES["server.js"].push(...SERVER_BOOT);
const pieceRe = target => new RegExp("^\\/\\/ SPLIT-2 " + target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + " piece (\\d+)\\n([\\s\\S]*?)^\\/\\/ SPLIT-2 end\\n", "gm");
function dbSource() { return splitSource("db.js", FILES["db.js"]); }
function splitSource(target, files) {
  const pieces = [];
  for (const rel of files) {
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
    const dir = path.posix.dirname(rel);
    for (const m of src.matchAll(pieceRe(target))) {
      const text = m[2].replace(/ __share\(\{ [\w$]+(?:, [\w$]+)* \}\);/g, "").replace(/\b(require|import)\((\s*)(["'`])(\.\.?\/[^"'`]*)/g, (x, kw, sp, q, spec) => {
        let r = path.posix.normalize(path.posix.join(dir, spec));
        if (!r.startsWith(".")) r = "./" + r;
        return kw + "(" + sp + q + r;
      });
      pieces.push({ n: Number(m[1]), text });
    }
  }
  return pieces.sort((a, b) => a.n - b.n).map(p => p.text).join("");
}


let espree = null;
function parser() {
  // eslint's parser (acorn + JSX), from the client's own dependencies — it is
  // installed wherever the suites run (CI runs `npm ci --prefix client`).
  if (!espree) espree = require(path.join(ROOT, "client", "node_modules", "espree"));
  return espree;
}
function parse(src, jsx) {
  return parser().parse(src, { ecmaVersion: "latest", sourceType: jsx ? "module" : "script", range: true, loc: false, ecmaFeatures: { jsx: !!jsx } });
}

// Cut `stmts` (a statement list whose text lies in src) into chunks: from the
// line after the previous statement to the end of this statement's line.
function tile(src, stmts, floor) {
  const out = [];
  for (let i = 0; i < stmts.length; i++) {
    const prevEnd = i === 0 ? floor : stmts[i - 1].range[1];
    let a = src.indexOf("\n", prevEnd); a = a === -1 ? prevEnd : a + 1;
    if (i === 0) a = floor;
    a = Math.min(a, stmts[i].range[0]);
    let b = src.indexOf("\n", stmts[i].range[1]); b = b === -1 ? src.length : b + 1;
    out.push({ node: stmts[i], text: src.slice(a, b), stmt: src.slice(stmts[i].range[0], stmts[i].range[1]) });
  }
  return out;
}

const ROUTE_METHODS = new Set(["get", "post", "put", "delete", "patch", "all"]);
function keyOf(node) {
  const n = node.type === "ExportNamedDeclaration" && node.declaration ? node.declaration : node;
  if (n.type === "FunctionDeclaration" || n.type === "ClassDeclaration") return "decl:" + n.id.name;
  if (n.type === "VariableDeclaration") return "decl:" + n.declarations.map(d => d.id.name || "_").join(",");
  if (n.type === "ImportDeclaration") return "import:" + n.source.value;
  if (n.type === "ExpressionStatement" && n.expression.type === "CallExpression") {
    const c = n.expression.callee, a0 = n.expression.arguments[0];
    if (c.type === "MemberExpression" && c.object.name === "app" && ROUTE_METHODS.has(c.property.name) && a0 && a0.type === "Literal")
      return "route:" + c.property.name + " " + a0.value;
  }
  return null;
}
const hash = t => crypto.createHash("sha1").update(t).digest("hex").slice(0, 16);

const isReq = (n, re) => n && n.type === "CallExpression" && n.callee.name === "require" && n.arguments[0] && re.test(String(n.arguments[0].value));
const ROUTES_MOD = /^\.\/routes\/[\w-]+$/;
// server.js: the wiring the split added
function isServerWiring(n) {
  if (n.type === "ExpressionStatement" && n.expression.type === "CallExpression") {
    const e = n.expression, c = e.callee;
    // app.use(require("./routes/X").routers.R)
    if (c.type === "MemberExpression" && c.object.name === "app" && c.property.name === "use" && e.arguments.length === 1) {
      const a = e.arguments[0];
      if (a.type === "MemberExpression" && a.object.type === "MemberExpression" && a.object.property.name === "routers" && isReq(a.object.object, ROUTES_MOD)) return true;
    }
    // require("./routes/X").mount({ ... })
    if (c.type === "MemberExpression" && c.property.name === "mount" && isReq(c.object, ROUTES_MOD)) return true;
  }
  // const { ... } = require("./routes/X")
  if (n.type === "VariableDeclaration" && n.declarations.length === 1 && isReq(n.declarations[0].init, ROUTES_MOD)) return true;
  return false;
}

// SPLIT-7: one handler's branches, read back in place. The Stripe webhook is a single
// statement; its event families live in their own files, and the door asks each in turn:
//     if (await giftEvents(event, res)) return;   // SPLIT-7: read in place from server/webhooks/stripe/gifts.js
// That line reads back as the live body of the function it names, so a suite sees the one
// handler. Plain text in, text out (route-diff.js reads a handler's own source through it too).
const IN_PLACE = /^[ \t]*if \(await (\w+)\(event, res\)\) return;   \/\/ SPLIT-7: read in place from (\S+)\n/gm;
function readInPlace(text, root = ROOT) {
  return text.replace(IN_PLACE, (m, fn, rel) => {
    const src = fs.readFileSync(path.join(root, rel), "utf8"), open = [`\nasync function ${fn}(event, res) {\n`, `\nasync function ${fn}(event, res, atGate) {\n`].find(o => src.includes(o)) || "\0";   // FIX-139: one is handed its gate
    const a = src.indexOf(open), b = src.indexOf("\n}\n", a);
    if (a < 0 || b < 0) throw new Error(`readSource: ${rel} does not hold ${fn}(event, res)`);
    return src.slice(a + open.length, b + 1);
  });
}
// The functions read back in place: not a piece of their own.
const inPlaceOf = parts => new Set(parts.flatMap(f => [...fs.readFileSync(path.join(ROOT, f), "utf8").matchAll(IN_PLACE)].map(m => m[2] + " " + m[1])));
const IN_PLACE_FNS = inPlaceOf(SPLIT7_WEBHOOKS);

// A routes/X.js module → its moved statements, in file order.
function modulePieces(rel, src) {
  const ast = parse(src, false);
  const body = ast.body;
  const mount = body.find(s => s.type === "FunctionDeclaration" && s.id.name === "mount");
  const exp = body.find(s => s.type === "ExpressionStatement" && s.expression.type === "AssignmentExpression"
    && s.expression.left.type === "MemberExpression" && s.expression.left.object.name === "module");
  if (!mount || !exp) return null; // not in the split shape (routes/migc.js): not a piece of anything
  // a helper module binds its imports with `({ ... } = ctx);` and keeps its
  // functions after mount(); a routes/jobs module keeps them inside mount()
  const first = mount.body.body[0];
  const lib = first && first.type === "ExpressionStatement" && first.expression.type === "AssignmentExpression";
  let stmts, floor;
  if (lib) {
    stmts = body.slice(body.indexOf(mount) + 1, body.indexOf(exp));
    floor = src.indexOf("\n", mount.range[1]) + 1;
  } else {
    stmts = mount.body.body;
    floor = src.indexOf("\n", mount.body.range[0]) + 1;
  }
  const chunks = tile(src, stmts, floor);
  // drop: `const { ... } = ctx;`, mirrored bindings, `app = routers.X;`
  const mirrored = new Set();
  for (const s of stmts) {
    if (s.type === "ExpressionStatement" && s.expression.type === "CallExpression" && s.expression.callee.type === "MemberExpression"
      && s.expression.callee.property.name === "then" && s.expression.arguments[0] && s.expression.arguments[0].type === "ArrowFunctionExpression") {
      const f = s.expression.arguments[0];
      const b = f.body.type === "BlockStatement" && f.body.body.length === 1 && f.body.body[0];
      if (b && b.type === "ExpressionStatement" && b.expression.type === "AssignmentExpression" && f.params[0] && b.expression.right.name === f.params[0].name) mirrored.add(s);
    }
  }
  return chunks.filter(({ node: s }, i) => {
    if (s.type === "FunctionDeclaration" && IN_PLACE_FNS.has(rel + " " + s.id.name)) return false;   // SPLIT-7: read where the door asks it
    if (s.type === "VariableDeclaration" && s.declarations.length === 1 && s.declarations[0].init && s.declarations[0].init.type === "Identifier" && s.declarations[0].init.name === "ctx") return false;
    if (mirrored.has(s)) return false;
    if (s.type === "VariableDeclaration" && s.kind === "let" && s.declarations.length === 1 && s.declarations[0].init && s.declarations[0].init.type === "Literal" && s.declarations[0].init.value === null
      && stmts[i + 1] && mirrored.has(stmts[i + 1])) return false;
    const e = s.type === "ExpressionStatement" ? s.expression : s.type === "VariableDeclaration" && s.kind === "let" && s.declarations.length === 1 ? { type: "Decl", d: s.declarations[0] } : null;
    if (e && e.type === "AssignmentExpression" && e.left.name === "app" && e.right.type === "MemberExpression" && e.right.object.name === "routers") return false;
    if (e && e.type === "Decl" && e.d.id.name === "app" && e.d.init && e.d.init.type === "MemberExpression" && e.d.init.object.name === "routers") return false;
    // SPLIT-1: a helper module hands its names back with `return { a, b };`
    if (s.type === "ReturnStatement" && i === stmts.length - 1 && s.argument && s.argument.type === "ObjectExpression"
      && s.argument.properties.every(p => p.shorthand)) return false;
    return true;
  }).map(c => ({ ...c, text: readInPlace(c.text) }))
    .map(c => ({ ...c, text: c.text.replace(/\b(import|require)\((\s*)(["'`])(\.\.?\/[^"'`]*)/g, (m, kw, sp, q, spec) => kw + "(" + sp + q + fromRoutes(rel, spec)) }))
    .map(c => ({ ...c, own: c.text, text: c.text.replace(/\b(import|require)\((\s*)(["'`])\.\.\//g, "$1($2$3./") }));   // own: as written in routes/ (groupText)
}

// SPLIT-1: a module below server/ reads a relative path from its own folder;
// read it back as it was written in routes/, where it was moved from.
function fromRoutes(rel, spec) {
  const dir = path.posix.dirname(rel);
  if (dir === "routes") return spec;
  let r = path.posix.relative("routes", path.posix.normalize(path.posix.join(dir, spec)));
  if (!r.startsWith(".")) r = "./" + r;
  return r;
}

// A client file → its statements; the split's own lines dropped.
const SIBLING = /^\.\/(DonorImport|DonorProfile|DonorDirectory|donorShared|Donors)$|^\.\/lib\/tabRegistry$|^\.\/(settings|import|home)\//;
const PART_HEADER_END = /^[\s\S]*?\/\/ Tests read it through readSource\([^\n]*\n/;
function clientPieces(rel, src, isPart) {
  const ast = parse(src, true);
  const chunks = tile(src, ast.body, 0);
  if (isPart && chunks.length) chunks[0] = { ...chunks[0], text: chunks[0].text.replace(PART_HEADER_END, "") }; // the part's own header
  return chunks.filter(({ node: s }) => {
    if (s.type === "ImportDeclaration" && (isPart || SIBLING.test(s.source.value))) return false; // a part's imports, and the wiring between parts
    if (s.type === "ExportNamedDeclaration" && !s.declaration) return false;                  // export { ... } lists and re-exports
    return true;
  });
}

function piecesOf(target) {
  // HOUSE-1: a piece is read back before it is placed, so it matches its hash in splitOrder.json
  const back = c => ({ ...c, text: readBack(c.text), ...(typeof c.stmt === "string" ? { stmt: readBack(c.stmt) } : {}) });
  const out = [];
  // SPLIT-1/SPLIT-3: routes/crm.js and routes/give.js, and the modules each was split into
  const groups = Object.fromEntries(Object.keys(GROUPS).map(g => [g, []]));
  for (const rel of FILES[target]) {
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
    if (target === "server.js") {
      if (SERVER_BOOT.includes(rel)) continue;   // SPLIT-2: read below, as server.js
      if (rel === "server.js") {
        const whole = SERVER_BOOT.length ? splitSource("server.js", ["server.js", ...SERVER_BOOT]) : src;
        const ast = parse(whole, false);
        for (const c of tile(whole, ast.body, 0)) if (!isServerWiring(c.node)) out.push({ ...back(c), file: rel });
      } else {
        const p = modulePieces(rel, src);
        const group = groupOf(rel);
        if (group === rel) out.push(groups[group]);   // its place in the list
        if (p) for (const c of p) (group ? groups[group] : out).push({ ...back(c), file: rel });
      }
    } else {
      for (const c of clientPieces(rel, src, rel !== target)) out.push({ ...c, file: rel });
    }
  }
  if (target !== "server.js") return out;
  // SPLIT-1/SPLIT-3: the pieces of routes/crm.js (and of routes/give.js), wherever
  // they live now, in the order that file held them (splitOrder.json), read as that one file.
  const seqs = new Map(Object.entries(groups).map(([g, list]) => [list, groupSeq(g, list)]));
  return out.flatMap(x => seqs.has(x) ? seqs.get(x) : [x]);
}
function groupSeq(g, list) {
  const order = fs.existsSync(ORDER_FILE) ? (JSON.parse(fs.readFileSync(ORDER_FILE, "utf8"))[g] || null) : null;
  return (order ? arrange(order, list, true) : list).map(p => ({ ...p, file: g }));
}

// Lay `rest` out in `order`: by hash, then by name; a statement with no place
// goes right after the one above it in its file. With `dropCopies`, a statement
// that has a place but was already placed (a copy) is dropped.
function arrange(order, rest, dropCopies) {
  const byHash = new Map(), byKey = new Map();
  rest.forEach((p, i) => {
    p.i = i; p.h = hash(p.text); p.k = keyOf(p.node) || "text:" + hash(p.stmt);
    if (!byHash.has(p.h)) byHash.set(p.h, []); byHash.get(p.h).push(p);
    if (p.k) { if (!byKey.has(p.k)) byKey.set(p.k, []); byKey.get(p.k).push(p); }
  });
  const used = new Set(), placed = [];
  const take = (m, k) => { const l = m.get(k); if (!l) return null; const p = l.find(x => !used.has(x)); if (p) used.add(p); return p || null; };
  for (const e of order) { const p = take(byHash, e.h); placed.push(p || e); }
  for (let j = 0; j < placed.length; j++) if (!placed[j].text) { const p = placed[j].k ? take(byKey, placed[j].k) : null; placed[j] = p; }
  const seq = placed.filter(Boolean);
  const ordered = dropCopies ? new Set(order.map(e => e.h)) : null;
  // statements with no place in the old order: right after the one above them in their file
  for (const p of rest) {
    if (used.has(p)) continue;
    if (dropCopies && ordered.has(p.h) && seq.some(x => x.h === p.h)) { used.add(p); continue; }
    const prev = rest.slice(0, p.i).reverse().find(x => x.file === p.file && seq.includes(x));
    seq.splice(prev ? seq.indexOf(prev) + 1 : 0, 0, p);
    used.add(p);
  }
  return seq;
}

function assemble(target) {
  const order = fs.existsSync(ORDER_FILE) ? (JSON.parse(fs.readFileSync(ORDER_FILE, "utf8"))[target] || null) : null;
  const pieces = piecesOf(target);
  if (!order) return pieces.map(p => p.text).join("");
  return arrange(order, pieces, false).map(p => p.text).join("");
}

const cache = new Map();
// HOUSE-1: the root's modules moved to server/<domain>/ (movedModules.json, new
// path → the root path it had). A moved module's text is read back as it was
// at the root, and so is every require() of one in a stitched file: a relative
// require()/import() reads "./x" for the "../x/x" or "./server/x/x" it is now.
// Only HOW a suite reads its source changed in HOUSE-1, never what it asserts.
const MOVED_FILE = (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, "movedModules.json"), "utf8")); } catch { return {}; } })();
const MOVED = MOVED_FILE.moved || {};
const NEW_OF = new Map(Object.entries(MOVED).map(([n, o]) => [o, n]));
// a split module's index reads back as the file it was split from (HOUSE-1: server/figures → figureSources)
const OLD_BARE = new Map([...Object.entries(MOVED), ...Object.entries(MOVED_FILE.split || {})].flatMap(([n, o]) => {
  const nb = n.replace(/\.js$/, ""), ob = o.replace(/\.js$/, "");
  return /\/index$/.test(nb) ? [[nb, ob], [nb.replace(/\/index$/, ""), ob]] : [[nb, ob]];
}));
// HOUSE-1 item 4: figureSources.js was split into server/figures/<domain>.js, each piece
// marked "// SPLIT-2 figureSources.js piece N"; readSource("figureSources.js") lays them back.
const FIGURE_PARTS = (() => { try { return fs.readdirSync(path.join(ROOT, "server", "figures")).filter(f => f.endsWith(".js")).sort().map(f => "server/figures/" + f); } catch { return []; } })();
const figuresSource = () => readBack(splitSource("figureSources.js", FIGURE_PARTS));
// a spec that names a moved module, read back as the path it had then: from a
// file at fromRel ("server.js" for a stitched text, whose specs read from the root)
function readBack(text, fromRel = "server.js") {
  if (!OLD_BARE.size) return text;
  const dir = path.posix.dirname(fromRel);
  return text.replace(/\b(require|import)\((\s*)(["'`])(\.\.?\/[^"'`]+?)\3/g, (m, kw, sp, q, spec) => {
    const ext = /\.js$/.test(spec) ? ".js" : "";
    const bare = path.posix.normalize(path.posix.join(dir, spec)).replace(/\.js$/, "");
    if (!OLD_BARE.has(bare)) return m;
    let r = path.posix.relative(dir, OLD_BARE.get(bare)) + ext;
    if (!r.startsWith(".")) r = "./" + r;
    return kw + "(" + sp + q + r + q;
  });
}
// a moved module's own text, its relative specs read from the root as before
function movedText(newRel) {
  const dir = path.posix.dirname(newRel);
  const src = fs.readFileSync(path.join(ROOT, newRel), "utf8");
  return src.replace(/\b(require|import)\((\s*)(["'`])(\.\.?\/[^"'`]*)/g, (m, kw, sp, q, spec) => {
    let r = path.posix.normalize(path.posix.join(dir, spec));
    if (r.startsWith("..")) return m;
    const ext = /\.js$/.test(r) ? ".js" : "", bare = r.replace(/\.js$/, "");
    r = (OLD_BARE.get(bare) || bare) + ext;
    return kw + "(" + sp + q + "./" + r;
  });
}

function readSource(rel) {
  const abs0 = path.isAbsolute(rel) ? rel : path.join(ROOT, rel);
  const key0 = path.relative(ROOT, abs0).split(path.sep).join("/");
  if (key0 === "figureSources.js" && FIGURE_PARTS.length) return figuresSource();
  const key = NEW_OF.get(key0) || key0;
  const abs = path.join(ROOT, key);
  if (MOVED[key]) return movedText(key);
  if (GROUP_TEXT.has(key)) return groupText(key);
  if (!FILES[key] || FILES[key].length === 1) return readBack(fs.readFileSync(abs, "utf8"), key);
  if (key === "db.js") return readBack(dbSource());
  const stamp = FILES[key].map(f => { try { return fs.statSync(path.join(ROOT, f)).mtimeMs; } catch { return 0; } }).join();
  const hit = cache.get(key);
  if (hit && hit.stamp === stamp) return hit.text;
  const text = readBack(assemble(key));
  cache.set(key, { stamp, text });
  return text;
}

// The order file is written ONCE, by the split, from the files before it.
function orderOf(target, srcByFile) {
  const src = srcByFile[target];
  const ast = parse(src, target !== "server.js");
  return tile(src, ast.body, 0).map(c => ({ h: hash(c.text), k: keyOf(c.node) || "text:" + hash(c.stmt) }));
}

// The files that now hold pieces of a split file (not the file itself). A suite
// that enumerates source files reads these through readSource(target) instead.
function splitParts() {
  return new Set(Object.entries(FILES).flatMap(([t, fs_]) => fs_.filter(f => f !== t)));
}

// SPLIT-1: the order of a split module's own pieces (written once, by the split).
function moduleOrderOf(rel, src) {
  return modulePieces(rel, src).map(p => ({ h: hash(p.text), k: keyOf(p.node) || "text:" + hash(p.stmt) }));
}

// SPLIT-3: routes/give.js read whole, as it was before its statements moved:
// its own text with mount()'s body laid back in from every piece, wherever it
// lives now. A suite that reads give.js for a line it pins keeps finding it.
function groupText(g) {
  const raw = fs.readFileSync(path.join(ROOT, g), "utf8");
  // a piece as it was written in routes/ (SPLIT-4: so a sibling's require("./crm") stays "./crm")
  const body = piecesOf("server.js").filter(p => p.file === g).map(p => readBack(p.own, g)).join("");
  const m = parse(raw, false).body.find(s => s.type === "FunctionDeclaration" && s.id.name === "mount");
  if (!m) return readBack(raw, g) + "\n" + body;
  const a = raw.indexOf("\n", m.body.range[0]) + 1, b = m.body.range[1] - 1;
  return readBack(raw.slice(0, a), g) + body + readBack(raw.slice(b), g);
}
const GROUP_TEXT = new Set(["routes/give.js", "routes/finance.js", "routes/webhooks.js", "routes/billing.js"]);   // SPLIT-4: finance.js too; SPLIT-7: webhooks.js and billing.js

// SPLIT-3: the order of a split file's pieces as the files hold them now (written
// once, by the split, before any statement moves): what groupSeq lays them out by.
function groupOrderOf(g) {
  return piecesOf("server.js").filter(p => p.file === g).map(p => ({ h: hash(p.text), k: keyOf(p.node) || "text:" + hash(p.stmt) }));
}

// SPLIT-2: a file's OWN text as it was before it was split into pieces (db.js,
// server.js), not the stitched whole. A suite that read the raw file reads this.
// For any other file, the file.
function splitText(rel) {
  if (rel === "db.js") return readBack(dbSource());
  if (rel === "server.js" && SERVER_BOOT.length) return readBack(splitSource("server.js", ["server.js", ...SERVER_BOOT]));
  if (rel === "figureSources.js" && FIGURE_PARTS.length) return figuresSource();
  const key = NEW_OF.get(rel) || rel;
  if (MOVED[key]) return movedText(key);
  if (GROUP_TEXT.has(key)) return groupText(key);
  return readBack(fs.readFileSync(path.join(ROOT, key), "utf8"), key);
}
// SPLIT-2: the files that hold another file's pieces; a suite that walks the
// tree reads the whole file through splitText and skips these.
const isSplitPiece = f => /^server\/boot\//.test(f) || /^server\/db\//.test(f) || /^server\/figures\//.test(f) || SERVER_MOVED.includes(f);

module.exports = { readSource, FILES, orderOf, moduleOrderOf, groupOrderOf, splitParts, splitText, isSplitPiece, MOVED, readInPlace };
