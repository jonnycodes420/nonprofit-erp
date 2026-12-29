// server/shared/connectionLost.js · FIX-197. A DROPPED CONNECTION FAILS THE WORK THAT WAS USING IT, AND NOTHING ELSE.
//
// pg reports a dropped connection as an "error" event: on the pool while nobody uses the connection, on the connection
// itself while somebody does. An "error" nobody listens for is an uncaught exception, and those stop the process, as they
// should. So every pool made in server/ goes through survive(), which listens in both places. The work that was using the
// connection gets its own error, as before; nothing is tried again here. tests/fix197-dropped-connection.test.js finds a
// pool made without it.
"use strict";

const dropped = { count: 0, lastAt: null };   // since this process started
const seen = new WeakSet();                   // both places can hear one drop: it is counted and logged once
const locks = new WeakMap();                  // connection -> the lock keys it keeps now (server/db/query.js)

function lost(where, client, message) {
  if (seen.has(client)) return;
  seen.add(client);
  dropped.count++;
  dropped.lastAt = new Date().toISOString();
  const kept = locks.get(client);
  // Postgres's own words and nothing else: no address, statement, value, or name of the lock.
  console.error(`[db] ${where} connection dropped${kept && kept.size ? " while it kept a lock" : ""}: ${message}`);
}

function survive(pool, where) {
  pool.on("error", (e, client) => lost(where, client || pool, e.message));
  pool.on("connect", client => {   // listens only: a statement here would run while pg is still connecting
    client.on("error", e => lost(where, client, e.message));
    // When Postgres ends a connection in the middle of a statement, pg fails the statement first and learns that the
    // connection is gone a moment later. In between, the pool lent it to the next in line, who failed too. Closing it here,
    // before the statement's owner gives it back, makes the pool open a new one instead.
    client.connection.on("errorMessage", m => {
      if ((m.severity !== "FATAL" && m.severity !== "PANIC") || seen.has(client)) return;
      lost(where, client, m.message);
      client.end().catch(() => {});
    });
  });
  return pool;
}

const keeps = (client, keys) => { locks.set(client, keys); };
const stats = () => ({ ...dropped });

module.exports = { survive, keeps, stats };
