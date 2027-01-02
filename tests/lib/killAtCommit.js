// tests/lib/killAtCommit.js · FIX-237. A server that dies as one transaction ends, the way a deploy or a crash can.
//
// Loaded before server.js (NODE_OPTIONS=-r). While the file named by KILL_AT_COMMIT holds { after } or { before } (a pattern found in a
// statement and its values), the first transaction with such a statement in it ends this process: after its COMMIT has answered, or
// before its COMMIT is sent. Outside a transaction a statement is its own commit. With { cut } nothing dies: the connection drops
// while Postgres is still working on the COMMIT, so its answer is lost.
// A transaction's end is noted whether or not anything is armed: one that ran before the arming left its connection marked as still
// inside it, so a later save on its own never stopped the server, and the test passed without a stop. Whoever arms this checks that
// the process really died (signalCode SIGKILL), or for { cut } and { fail } that the file is gone.
// FIX-255: { at, n } ends the process once the n-th such statement has answered, in a transaction or out of one, and { fail, n } answers
// the n-th with an error and ends nothing, as a statement that took too long does. `only` is a text its values must hold (an
// organization's id), so that the server's own work beside the request is never counted (FIX-258: with { after }, { before }
// and { cut } too; a booting server writes its fixture organization's drafts, and one test in forty died on those). { hold, n } ends nothing: the n-th has its answer kept
// back for `ms`, and the file is gone once it is being held, so that somebody else's work can be put in between. `until` names a file that
// ends the wait when it appears: work that must be DONE meanwhile is waited for, however slow the machine, with `ms` as the most it waits.
"use strict";
let seen = 0;
const fs = require("fs"), ARM = process.env.KILL_AT_COMMIT;
if (ARM) {
  // A port somebody else took first: Express gives the error to the callback that says "running", so it is said here, before that.
  const net = require("net").Server.prototype, listen = net.listen;
  net.listen = function (...a) { this.prependOnceListener("error", e => console.error(`[port] not ours: ${e.code}`)); return listen.apply(this, a); };
  const proto = require("pg").Client.prototype, send = proto.query;
  const heldFor = arm => new Promise(ok => { const look = arm.until && setInterval(() => { if (fs.existsSync(arm.until)) go(); }, 25), most = setTimeout(() => go(), arm.ms || 1000), go = () => { clearInterval(look); clearTimeout(most); ok(); }; });
  const die = () => { fs.rmSync(ARM, { force: true }); process.kill(process.pid, "SIGKILL"); return new Promise(() => {}); };
  proto.query = function (c, ...rest) {
    const text = typeof c === "string" ? c : (c && c.text) || "";
    let arm = null; try { arm = JSON.parse(fs.readFileSync(ARM, "utf8")); } catch { /* not armed */ }
    if (/^\s*BEGIN/i.test(text)) { this.inTx = true; this.hit = false; }
    const commit = /^\s*COMMIT/i.test(text), back = /^\s*ROLLBACK(?! TO)/i.test(text);
    if (!arm) { if (commit || back) this.inTx = this.hit = false; return send.call(this, c, ...rest); }
    if (back) this.inTx = this.hit = false;
    const values = JSON.stringify((c && c.values) || (Array.isArray(rest[0]) ? rest[0] : []));
    if (arm.at || arm.fail || arm.hold) {
      if (!new RegExp(arm.at || arm.fail || arm.hold, "i").test(text) || (arm.only && !values.includes(arm.only)) || ++seen !== (arm.n || 1)) return send.call(this, c, ...rest);
      seen = 0;
      const cb = typeof rest[rest.length - 1] === "function" ? rest.pop() : null;   // the pool asks with a callback, a transaction with a promise
      if (arm.at) { const p = send.call(this, c, ...rest).then(die); return cb ? void p.catch(cb) : p; }
      if (arm.hold) {
        const p = send.call(this, c, ...rest).then(r => { fs.rmSync(ARM, { force: true }); return heldFor(arm).then(() => r); });
        return cb ? void p.then(r => cb(null, r), cb) : p;
      }
      fs.rmSync(ARM, { force: true });
      const e = Object.assign(new Error("canceling statement due to statement timeout"), { code: "57014" });
      return cb ? void process.nextTick(cb, e) : Promise.reject(e);
    }
    if (!commit && (!arm.only || values.includes(arm.only)) && new RegExp(arm.after || arm.before || arm.cut, "i").test(text + " " + values)) this.hit = true;
    if (arm.cut && commit && this.hit) { fs.rmSync(ARM, { force: true }); setTimeout(() => this.connection.stream.destroy(new Error("Connection terminated unexpectedly")), 300); }
    const ends = this.hit && (commit || !this.inTx);
    if (commit) this.inTx = this.hit = false;
    if (arm.before && ends) return die();
    if (!(arm.after && ends)) return send.call(this, c, ...rest);
    const cb = typeof rest[rest.length - 1] === "function" ? rest.pop() : null;   // the pool asks with a callback, a transaction with a promise
    const p = send.call(this, c, ...rest).then(die);
    return cb ? void p.catch(cb) : p;
  };
}
