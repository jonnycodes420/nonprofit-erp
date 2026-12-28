// tests/lib/fix100Child.js · FIX-100. ONE START OF THE SCHEMA, IN A PROCESS OF ITS OWN.
// node tests/lib/fix100Child.js '{"root":"<tree>", ...}' with DATABASE_URL set. Prints one line of JSON.
//   root     the tree whose code starts (this one, or the one before FIX-100)
//   fail     a file under root whose run() throws
//   meet     { dir, on }: before sending a statement that contains `on`, wait until two processes have come to it (or 6 s)
//   changes  the folder new changes are read from
//   pause    { on, ms }: hold still for ms before the statement that contains `on`
"use strict";
const fs = require("fs"), path = require("path");
const o = JSON.parse(process.argv[2]);
const at = p => path.join(o.root, p);
const { Client } = require(at("node_modules/pg"));
const sleep = ms => new Promise(r => setTimeout(r, ms));
let statements = 0;
const send = Client.prototype.query;
Client.prototype.query = function (text, ...rest) {
  statements++;
  const s = typeof text === "string" ? text : (text && text.text) || "";
  if (o.meet && s.includes(o.meet.on)) return meet().then(() => send.call(this, text, ...rest));
  if (o.pause && s.includes(o.pause.on)) { process.stderr.write("[child] paused\n"); return sleep(o.pause.ms).then(() => send.call(this, text, ...rest)); }
  return send.call(this, text, ...rest);
};
async function meet() {
  fs.writeFileSync(path.join(o.meet.dir, String(process.pid)), "");
  for (let i = 0; i < 300 && fs.readdirSync(o.meet.dir).length < 2; i++) await sleep(20);
}
const say = out => { process.stdout.write("\n@@" + JSON.stringify(out) + "\n"); };
(async () => {
  if (o.fail) require(at(o.fail)).run = async () => { throw new Error("planted failure"); };
  if (o.changes && fs.existsSync(at("server/db/changeRecord.js"))) require(at("server/db/changeRecord")).where.dir = o.changes;
  const t0 = performance.now();
  const { initSchema } = require(at("server/db/schema"));
  const ran = await initSchema();
  const out = { ok: true, ran, statements, ms: Math.round(performance.now() - t0) };
  // What boot leaves building behind it: asking again waits for it.
  const { pool } = require(at("server/db/pool"));
  for (const [f, fn] of [["list5Indexes", "ensureList5Indexes"], ["scale4Indexes", "ensureScale4Indexes"], ["fix80Indexes", "ensureFix80Indexes"]])
    for (let i = 0; i < 20; i++) { try { await require(at("server/db/" + f))[fn](pool); break; } catch (e) { if (e.code !== "55P03") throw e; } }
  if (fs.existsSync(at("server/db/changeRecord.js"))) {
    out.waited = require(at("server/db/changeRecord")).waited();
    const L = require(at("server/db/layout"));
    for (let i = 0; i < 200 && !/^[0-9a-f]{16}$/.test(L.now()); i++) await sleep(50);
    out.health = require(at("server/db/changeRecord")).healthNow();
  }
  say(out); process.exit(0);
})().catch(e => { say({ ok: false, error: e.message, statements }); process.exit(1); });
