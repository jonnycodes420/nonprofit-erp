// server/atlas/agent/words.js · AGENT-6. HOW A TOOL RESULT WRITES A VALUE.
//
// The model copies what it reads, so every amount, date and gap of time is already in words here, worked out by code.
"use strict";
const { agoWords } = require("../../../shared/numbers/ago");   // FIX-72 item 1: the one relative day
const { formatCentsPlain } = require("../../money/cents");
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY = /^\d{4}-\d{2}-\d{2}/;
const usd = cents => formatCentsPlain(cents);
const day = d => (DAY.test(String(d || "")) ? `${MON[+String(d).slice(5, 7) - 1]} ${+String(d).slice(8, 10)}, ${String(d).slice(0, 4)}` : null);
const addDays = (d, n) => { const t = new Date(`${d}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const addMonths = (d, n) => { const t = new Date(`${d}T12:00:00Z`), on = t.getUTCDate(); t.setUTCDate(1); t.setUTCMonth(t.getUTCMonth() + n);
  t.setUTCDate(Math.min(on, new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate())); return t.toISOString().slice(0, 10); };
function ago(d, today) {
  if (!DAY.test(String(d || "")) || d > today) return null;
  const days = Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${String(d).slice(0, 10)}T12:00:00Z`)) / 86400000);
  if (days < 45) return agoWords(days);
  let m = (Number(today.slice(0, 4)) - Number(d.slice(0, 4))) * 12 + Number(today.slice(5, 7)) - Number(d.slice(5, 7));
  if (today.slice(8, 10) < d.slice(8, 10)) m--;
  return m < 24 ? `${m} months ago` : `${Math.floor(m / 12)} years ago`;
}
// Words a person typed or imported: handed over as data under one key, cut to length.
const untrusted = (v, max = 500) => { const t = String(v == null ? "" : v).replace(/\s+/g, " ").trim(); return t ? { untrusted: t.length > max ? `${t.slice(0, max)}…` : t } : null; };
const qs = o => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => [k, typeof v === "object" ? JSON.stringify(v) : String(v)])).toString();
module.exports = { usd, day, addDays, addMonths, ago, untrusted, qs, DAY };
