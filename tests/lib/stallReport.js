// tests/lib/stallReport.js · CI-SPEED-2 item 5. A SUITE STALLED: WAS IT A SLOW MACHINE OR A LOCK?
//
// On #915's first run three suites that take 6 to 21 s hit their 300 s limit, every repeat passed, and
// nothing said what the server or the database had been doing. tests/lib/suiteLimit.js asks this, just
// before it stops a stalled suite, and writes `<suite>.stall.txt` beside its log (in the shard's artifact):
//   the machine    load, cores, free memory, the busiest programs by name
//   the server     the requests it has not answered, oldest first (openRequests.js), or that it did not reply
//   the database   every session at work or waiting: what it waits on, for how long, and who blocks whom,
//                  and the queue's running jobs, by name
//
// NO SECRETS AND NO ROW DATA. A program is its name, never its arguments. A request is its method and the
// route it matched. A query loses every quoted string and number (`maskSql`), and the values of a
// parameter are never read: Postgres does not show them.
"use strict";
const fs = require("fs");
const os = require("os");
const { execFileSync } = require("child_process");

const { workerGone } = require("./leftoverJobs");

const sleep = ms => new Promise(r => setTimeout(r, ms));

function maskSql(sql) {
  return String(sql || "")
    .replace(/\/\*[\s\S]*?(\*\/|$)|--[^\n]*/g, " ")                              // a comment may say anything
    .replace(/\$([A-Za-z_]*)\$[\s\S]*?(\$\1\$|$)/g, "?")                         // $$ ... $$, whole or cut short
    .replace(/[eE]?'(?:[^'\\]|''|\\[\s\S])*('|$)/g, "?")                         // '...', whole or cut short
    .replace(/(?<![\w$])\d[\w.]*/g, "?")                                         // a number; $1 and t0 stay
    .replace(/\?(\s*,\s*\?)+/g, "?, …").replace(/\s+/g, " ").trim().slice(0, 220);
}

function machine() {
  const out = [`load ${os.loadavg().map(n => n.toFixed(1)).join(" ")} on ${os.cpus().length} cores · ${Math.round(os.freemem() / 1048576)} MB free of ${Math.round(os.totalmem() / 1048576)}`];
  try {
    const rows = execFileSync("ps", ["-Ao", "pcpu=,comm="], { encoding: "utf8", timeout: 3000 }).split("\n")
      .map(l => l.trim().match(/^([\d.]+)\s+(.+)$/)).filter(Boolean).map(m => ({ cpu: Number(m[1]), name: m[2].split("/").pop().split(" ")[0].slice(0, 24) }));
    out.push("busiest: " + (rows.sort((a, b) => b.cpu - a.cpu).slice(0, 6).filter(r => r.cpu > 0).map(r => `${r.name} ${r.cpu}%`).join(", ") || "nothing"));
  } catch { out.push("busiest: ps did not answer"); }
  return out;
}

async function server(pid, file) {
  if (!pid || !file) return ["(this run did not start the server through tests/shard.sh)"];
  try { fs.rmSync(file, { force: true }); process.kill(pid, "SIGUSR2"); } catch { return ["the server is not running"]; }
  for (let i = 0; i < 30; i++) {
    if (fs.existsSync(file)) {
      let j;
      try { j = JSON.parse(fs.readFileSync(file, "utf8")); } catch { return ["its answer was unreadable"]; }
      return [`answered in ${i * 100} ms · ${j.served} requests so far · ${j.rssMb} MB · ${j.open.length} not answered yet`,
        ...j.open.slice(0, 20).map(r => `  ${(r.openMs / 1000).toFixed(1)}s  ${r.method} ${r.path}`)];
    }
    await sleep(100);
  }
  return ["did not reply in 3 s: its event loop was busy or stuck"];
}

const SESSIONS = `SELECT pid, state, COALESCE(wait_event_type || ':' || wait_event, 'running') AS waits,
    ROUND(EXTRACT(EPOCH FROM clock_timestamp() - query_start))::int AS query_s,
    ROUND(EXTRACT(EPOCH FROM clock_timestamp() - xact_start))::int AS xact_s,
    pg_blocking_pids(pid)::text AS blocked_by, query
  FROM pg_stat_activity
  WHERE backend_type = 'client backend' AND pid <> pg_backend_pid() AND (state <> 'idle' OR xact_start IS NOT NULL)
  ORDER BY (cardinality(pg_blocking_pids(pid)) > 0) DESC, query_start LIMIT 30`;
async function database(url) {
  if (!url) return ["(no DATABASE_URL)"];
  const { Client } = require("pg");
  const c = new Client({ connectionString: url, ssl: false, connectionTimeoutMillis: 3000, query_timeout: 3000 });
  c.on("error", () => {});
  try {
    await c.connect();
    const { rows: [n] } = await c.query("SELECT COUNT(*)::int AS sessions, current_setting('max_connections') AS most FROM pg_stat_activity");
    const { rows } = await c.query(SESSIONS);
    // What a suite's write waits for (tests/lib/drainQueue.js): the job's name, never its payload.
    const jobs = (await c.query("SELECT name, locked_by, EXTRACT(EPOCH FROM clock_timestamp() - started_at)::int AS s FROM job_queue WHERE status = 'running' ORDER BY started_at LIMIT 10").catch(() => ({ rows: [] }))).rows;
    return [`${n.sessions} of ${n.most} connections · ${rows.length} at work or in a transaction · ${rows.filter(r => r.blocked_by !== "{}").length} blocked by another`,
      ...rows.map(r => `  pid ${r.pid} ${r.state} · ${r.waits} · query ${r.query_s ?? "?"}s, transaction ${r.xact_s ?? "-"}s${r.blocked_by !== "{}" ? ` · BLOCKED BY ${r.blocked_by}` : ""} · ${maskSql(r.query)}`),
      `${jobs.length} job${jobs.length === 1 ? "" : "s"} running`, ...jobs.map(j => `  ${j.s}s  ${j.name}${workerGone(j.locked_by) ? " · ITS PROCESS IS GONE" : ""}`)];
  } catch (e) { return [`did not answer: ${e.code || "no reply in 3 s"}`]; }
  finally { c.end().catch(() => {}); }
}

async function report(name, env = process.env) {
  const [s, d] = await Promise.all([server(Number(env.STALL_SERVER_PID) || 0, env.STALL_WATCH_FILE), database(env.DATABASE_URL)]);
  return [`${name} stalled. What was going on just before it was stopped:`, "", "THE MACHINE", ...machine(), "", "THE SERVER", ...s, "", "THE DATABASE", ...d, ""].join("\n");
}
module.exports = { report, maskSql };
