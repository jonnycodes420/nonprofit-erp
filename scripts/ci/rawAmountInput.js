// scripts/ci/rawAmountInput.js · FIX-70 item 4. EVERY MONEY BOX IS THE ONE MONEY BOX.
//
// "abc123" saved $123: a type="number" box (or an onChange that strips what isn't a digit) drops the letters as they
// are typed, and the form saves what is left. client/src/components/inputs/AmountInput.jsx shows what was typed and
// says so beside the box. This finds an <input> in the client that holds money without it: one whose value is a money
// field, or a numeric one labelled with money. arch-check's "raw-amount-input" is a hard rule, so it stays at zero.
// RAW_AMOUNT_OK with a reason, inside the tag, excuses a box that isn't money.
"use strict";

// The marketing site's calculators (client/src/marketing/) save nothing, so they are out of it.
const isClient = f => /^client\/src\/(?!marketing\/).*\.jsx$/.test(f) && f !== "client/src/components/inputs/AmountInput.jsx";
const MONEY = /\$(?![{\w])|\b(?:usd|dollars?|price|fmv)\b|(?:amount|amt\b|goal_?amount|dollars|pledge|price|fmv|slip_?total|target_?amount|buy_?now|starting_?bid|bid_?increment|award_?(?:min|max)|usd|(?:_c|C)ents)/i;
const FIELD = /(?:amount|amt|dollars|price|fmv|slip_?total|buy_?now|starting_?bid|bid_?increment|award_?(?:min|max)|usd|(?:_c|C)ents)\s*(?:\?\?\s*""|\|\|\s*""|\/\s*100|\))?\s*$/i;
const OTHER = /\btype=(?:"|\{")(?:checkbox|radio|hidden|date|file|email|tel|search|range|time|password)"/;
const NUMERIC = /\btype=(?:"|\{")number"|\binputMode=(?:"|\{")(?:decimal|numeric)"|replace\(\/\[\^0-9/;

// The whole of each `<input ...>` tag, braces and quotes followed.
function tags(src) {
  const out = [], re = /<input\b/g;
  for (let m; (m = re.exec(src));) {
    let i = m.index + 6, depth = 0;
    for (; i < src.length; i++) {
      const c = src[i];
      if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0) break;
    }
    out.push({ at: m.index, tag: src.slice(m.index, i + 1) });
  }
  return out;
}
// The expression a box shows: value={...}
function shown(tag) {
  const i = tag.indexOf("value={");
  if (i < 0) return "";
  let d = 1, j = i + 7;
  for (; j < tag.length && d; j++) d += tag[j] === "{" ? 1 : tag[j] === "}" ? -1 : 0;
  return tag.slice(i + 7, j - 1).trim();
}
function findings(src) {
  return tags(src).filter(({ tag, at }) => !OTHER.test(tag) && !/RAW_AMOUNT_OK/.test(tag) && (FIELD.test(shown(tag)) || (NUMERIC.test(tag) && (MONEY.test(tag) || src.slice(Math.max(0, at - 120), at).includes("($)")))))
    .map(({ at, tag }) => ({ line: src.slice(0, at).split("\n").length, tag: tag.replace(/\s+/g, " ").slice(0, 160) }));
}

module.exports = { isClient, findings, tags };

if (require.main === module) {
  const fs = require("fs"), { execFileSync } = require("child_process");
  const want = process.argv.slice(2);
  const files = want.length ? want : execFileSync("git", ["ls-files", "client/src"], { encoding: "utf8" }).split("\n").filter(isClient);
  for (const f of files) for (const h of findings(fs.readFileSync(f, "utf8"))) console.log(`${f}:${h.line}  ${h.tag}`);
}
