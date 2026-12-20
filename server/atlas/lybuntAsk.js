// server/atlas/lybuntAsk.js · ATLAS-29 item 4. LYBUNT IS SAID WITH ONE PERIOD, THE ONE REPORTS PRINTS.
//
// Jarvis (19 to 20 Dec): 792 people and $247,725.41 every time, but the words "flipped between calendar phrasing and fiscal
// phrasing": a model worded the period afresh on each run, and the Ask box said "You named calendar years" to "for what
// period?". How many, how much and what period are one question here, answered by the report's own read (populations.js) with the
// definition Reports prints (shared/populationWords.js). Anything narrower (a town, an amount, "in calendar years") is not this.
"use strict";
const SAID = /\blybunts?\b/;
const FILL = new Set(("how many much which what whats is are was were be been do does did have has the a an our my we us you i people person donors donor givers supporters " +
  "for of in by to on or and period periods year years yearly time timeframe span dates cover covers covered use uses used counted count counts counting calculated measured based mean means meaning define defined definition " +
  "fiscal calendar steward it its they them their right now today currently total number me tell give all worth gave given give dollars money about stand stands lapsed").split(" "));

function read(text) {
  const t = String(text || "").toLowerCase().replace(/[’‘`]/g, "'").replace(/'s\b/g, "").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  if (!t || t.length > 140 || !SAID.test(t)) return null;
  if (/\bcalendar\b/.test(t) && !/\bfiscal\b/.test(t)) return null;   // she asked for calendar years: the report's other year mode
  if (!/\b(?:how (?:many|much)|periods?|years?|timeframe|span|dates|counts?|counted|mean|means|defined?|definition|number|total|worth)\b/.test(t) || /\b(?:list|show|who)\b/.test(t)) return null;   // "give me the LYBUNT list" is the agent's, every row of it
  if (t.replace(SAID, " ").split(" ").some(w => w && !FILL.has(w))) return null;
  return { kind: "population", key: "lybunt", words: String(text || "").trim(), ...(/\blapsed\b/.test(t) ? { lapsedWord: true } : {}) };
}

async function run(st, deps) {
  const out = await require("./populations").populationAnswer("lybunt", { ...deps, calendar: false, year: null });
  if (out && st.lapsedWord) out.line = await require("./lapsedWord").lapsedLine(out.line, deps);
  return out;
}
// The sentence Reports prints under the list, word for word.
const definition = () => require("../../shared/populationWords.js").population("lybunt").sentence;

module.exports = { read, run, definition, SAID };
