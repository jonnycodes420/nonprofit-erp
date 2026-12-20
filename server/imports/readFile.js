// server/imports/readFile.js · FIX-71 item 3. A BIG FILE IS READ ON ITS OWN THREAD.
//
// Reading 100,000 rows (shared/sheetRead.js understand) is seven seconds of arithmetic. Done in the server's own thread it
// held every request from every organization that long: the Donors list sat on "Loading donors..." while somebody else's
// file was read. Over BIG rows the same function runs on a worker thread and the answer is copied back (under half a
// second). A small file is read where it was, and a thread that fails to run is read here too, so a file always reads.
"use strict";
const path = require("path");
const BIG = 5000;
const rowsOf = sheets => (sheets || []).reduce((n, s) => n + ((s && s.grid && s.grid.length) || 0), 0);

async function readFile(args) {
  const here = async () => (await import("../../shared/sheetRead.js")).understand(args);
  if (rowsOf(args.sheets) <= BIG) return here();
  const { Worker } = require("worker_threads");
  try {
    return await new Promise((resolve, reject) => {
      const w = new Worker(path.join(__dirname, "readWorker.mjs"), { workerData: args });
      w.once("message", resolve);
      w.once("error", reject);
      w.once("exit", code => reject(new Error(`the reading thread stopped (${code})`)));   // after a message this is ignored
    });
  } catch (e) {
    console.error("[imports] reading a big file on its own thread:", e.message);
    return here();
  }
}
module.exports = { readFile, BIG };
