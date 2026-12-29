// tests/lib/killAtCommit.js · FIX-237. A server that dies as one transaction ends, the way a deploy or a crash can.
//
// Loaded before server.js (NODE_OPTIONS=-r). While the file named by KILL_AT_COMMIT holds { after } or { before } (a pattern found in a
// statement and its values), the first transaction with such a statement in it ends this process: after its COMMIT has answered, or
// before its COMMIT is sent. Outside a transaction a statement is its own commit. With { cut } nothing dies: the connection drops
// while Postgres is still working on the COMMIT, so its answer is lost.
"use strict";
const fs = require("fs"), ARM = process.env.KILL_AT_COMMIT;
if (ARM) {
  const proto = require("pg").Client.prototype, send = proto.query;
  const die = () => { fs.rmSync(ARM, { force: true }); process.kill(process.pid, "SIGKILL"); return new Promise(() => {}); };
  proto.query = function (c, ...rest) {
    const text = typeof c === "string" ? c : (c && c.text) || "";
    let arm = null; try { arm = JSON.parse(fs.readFileSync(ARM, "utf8")); } catch { /* not armed */ }
    if (/^\s*BEGIN/i.test(text)) { this.inTx = true; this.hit = false; }
    if (!arm) return send.call(this, c, ...rest);
    const commit = /^\s*COMMIT/i.test(text), values = JSON.stringify((c && c.values) || (Array.isArray(rest[0]) ? rest[0] : []));
    if (!commit && new RegExp(arm.after || arm.before || arm.cut, "i").test(text + " " + values)) this.hit = true;
    if (arm.cut && commit && this.hit) { fs.rmSync(ARM, { force: true }); setTimeout(() => this.connection.stream.destroy(new Error("Connection terminated unexpectedly")), 300); }
    if (arm.before && commit && this.hit) return die();
    const p = send.call(this, c, ...rest);
    if (!(arm.after && this.hit && (commit || !this.inTx) && p && p.then)) { if (commit) this.inTx = false; return p; }
    return p.then(die);
  };
}
