// FIX-250 · is this database on this machine? The one answer behind "may this copy use a development value": auth.js
// (jwtSecretProblem) and scripts/lib/demoPassword.js (first start, the demo seeds) all ask it here.
// The host is read the way pg reads it, so `?host=` counts. Unset, unreadable or a socket path is "no": the strict answer.
const { Client } = require("pg");
function databaseIsLocal(url) {
  if (!url) return false;
  try { return ["localhost", "127.0.0.1"].includes(new Client({ connectionString: String(url) }).host); } catch { return false; }
}
module.exports = { databaseIsLocal };
