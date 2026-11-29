// tests/fixtures/import/types1/gen.cjs · TYPES-1 item 5. FILES THAT MIX EVERY KIND OF ROW, AND THEIR KEY.
//
// genFile(seed) writes one made-up gift file from a seeded generator (mulberry32), so a failure names its seed
// and comes back exactly. Each file mixes: gifts (ISO, US, European and Excel-serial dates, and blank dates),
// exact copies (the same Gift ID and every cell), refunds of an earlier gift, soft credits spelled several ways,
// pledges and pledge payments, a total line, garbage amounts and unreadable dates, blank lines, a semicolon file
// with comma decimals, and UTF-16. The key comes from what the generator wrote, never from the reader:
//   rows       the rows below the header (blank lines are not rows)
//   moneyCents gifts + payments - refunds: what lands as money received
//   softRows / pledgeRows / asideRows    soft credits, pledges, rows that must be set aside
// Names are invented. Nothing here reads the clock: dates fall in 2024 to Oct 2026.
"use strict";

function mulberry32(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const FIRST = ["Ava", "Ben", "Cal", "Dee", "Eli", "Fay", "Gus", "Hal", "Ida", "Jon", "Kit", "Lou", "Mae", "Ned", "Ora", "Pip"];
const LAST = ["Quillon", "Ravenor", "Sallow", "Tamsett", "Ulvery", "Vantor", "Wexley", "Yarrow", "Zelling", "Brannock", "Corvell", "Drummel"];
const SOFT_WORDS = ["soft_credit", "Soft Credit", "soft-credit", "SOFT CREDIT", "SC"];
const PAY_WORDS = ["pledge_payment", "Pledge Payment", "Pledge Pmt"];
const PLEDGE_WORDS = ["pledge", "Pledge", "Commitment"];

const pad = n => String(n).padStart(2, "0");
const EPOCH = Date.UTC(1899, 11, 30);
function dayOf(r) {   // a civil day from 2024-01-13 to 2026-10-28; the day is past 12, so 3/14/2025 is never a question
  const y = 2024 + Math.floor(r() * 3), m = 1 + Math.floor(r() * (y === 2026 ? 10 : 12)), d = 13 + Math.floor(r() * 16);
  return { y, m, d, iso: `${y}-${pad(m)}-${pad(d)}` };
}

function genFile(seed) {
  const r = mulberry32(seed);
  const pick = a => a[Math.floor(r() * a.length)];
  const euro = r() < 0.2, utf16 = r() < 0.15;
  const delim = euro ? ";" : ",";
  const dateStyle = euro ? "eu" : pick(["iso", "iso", "us", "serial"]);
  const fmtDate = ({ y, m, d, iso }) => dateStyle === "iso" ? iso : dateStyle === "us" ? `${m}/${d}/${y}` : dateStyle === "eu" ? `${pad(d)}.${pad(m)}.${y}`
    : String(Math.round((Date.UTC(y, m - 1, d) - EPOCH) / 86400000));
  const fmtAmt = c => { const s = (Math.abs(c) / 100).toFixed(2); return (c < 0 ? "-" : "") + (euro ? s.replace(".", ",") : s); };
  const people = [];
  const nPeople = 3 + Math.floor(r() * 6);
  for (let i = 0; i < nPeople; i++) {
    const first = FIRST[(seed + i * 7) % FIRST.length], last = LAST[(seed * 3 + i * 5) % LAST.length];
    people.push({ name: `${first} ${last}${i}`, email: `t1.${seed}.${i}@example.test` });
  }
  const header = ["Name", "Email", "Amount", "Date", "Type", "Gift ID"];
  const lines = [], key = { rows: 0, moneyCents: 0, giftRows: 0, softRows: 0, pledgeRows: 0, paymentRows: 0, refundRows: 0, asideRows: 0, dupRows: 0 };
  const gifts = [], pledges = [];
  let gid = 1;
  const nRows = 6 + Math.floor(r() * 22);
  for (let k = 0; k < nRows; k++) {
    const p = pick(people), roll = r();
    const day = dayOf(r);
    if (roll < 0.45 || !gifts.length) {   // a gift; one in ten undated
      const cents = 100 * (5 + Math.floor(r() * 500)) + (r() < 0.3 ? Math.floor(r() * 100) : 0);
      const undated = r() < 0.1;
      const g = { p, cents, date: undated ? "" : fmtDate(day), id: `G${seed}-${gid++}`, type: pick(["gift", "cash", "Check", ""]) };
      gifts.push(g); lines.push([p.name, p.email, fmtAmt(cents), g.date, g.type, g.id]);
      key.rows++; key.giftRows++; key.moneyCents += cents;
    } else if (roll < 0.53) {   // an exact copy of an earlier gift (its ID and every cell): set aside
      const g = pick(gifts);
      lines.push([g.p.name, g.p.email, fmtAmt(g.cents), g.date, g.type, g.id]);
      key.rows++; key.asideRows++; key.dupRows++;
    } else if (roll < 0.6) {   // a refund of an earlier dated gift, in full, once
      const g = gifts.find(x => !x.refunded && x.date);
      if (!g) { k--; continue; }
      g.refunded = true;
      lines.push([g.p.name, g.p.email, fmtAmt(-g.cents), g.date, "refund", `G${seed}-${gid++}`]);
      key.rows++; key.refundRows++; key.moneyCents -= g.cents;
    } else if (roll < 0.7) {   // a soft credit on an earlier dated gift, to someone else
      const g = gifts.find(x => x.date && !x.soft && x.p !== p);
      if (!g) { k--; continue; }
      g.soft = true;
      lines.push([p.name, p.email, fmtAmt(g.cents), g.date, pick(SOFT_WORDS), ""]);
      key.rows++; key.softRows++;
    } else if (roll < 0.78) {   // a pledge, then maybe a payment on it
      if (pledges.some(x => x.p === p)) { k--; continue; }
      const cents = 100 * (100 + Math.floor(r() * 900));
      pledges.push({ p, cents });
      lines.push([p.name, p.email, fmtAmt(cents), fmtDate(day), pick(PLEDGE_WORDS), `P${seed}-${gid++}`]);
      key.rows++; key.pledgeRows++;
      if (r() < 0.6) {
        const pay = Math.floor(cents / 2);
        const later = { ...day, y: Math.min(day.y + 1, 2026), m: Math.min(day.m, 10) };
        later.iso = `${later.y}-${pad(later.m)}-${pad(later.d)}`;
        lines.push([p.name, p.email, fmtAmt(pay), fmtDate(later), pick(PAY_WORDS), `G${seed}-${gid++}`]);
        key.rows++; key.paymentRows++; key.moneyCents += pay;
      }
    } else if (roll < 0.86) {   // garbage: an amount that is no number, or a date nobody can read
      if (r() < 0.5) lines.push([p.name, p.email, pick(["n/a", "abc", "TBD"]), fmtDate(day), "gift", `G${seed}-${gid++}`]);
      else lines.push([p.name, p.email, fmtAmt(2500), pick(["next Friday", "sometime", "2026-13-45"]), "gift", `G${seed}-${gid++}`]);
      key.rows++; key.asideRows++;
    } else {   // a blank line: no row
      lines.push(["", "", "", "", "", ""]);
    }
  }
  if (r() < 0.4) {   // a total line under the rows: what the money rows above add to
    const sum = lines.reduce((a, l) => { const v = Number(String(l[2]).replace(",", ".")); return a + (Number.isFinite(v) && l[0] ? Math.round(v * 100) : 0); }, 0);
    lines.push(["TOTAL", "", fmtAmt(sum), "", "", ""]);
    key.rows++; key.asideRows++;
  }
  const text = [header, ...lines].map(l => l.join(delim)).join("\r\n") + "\r\n";
  const name = `types1-${seed}${euro ? "-eu" : ""}${utf16 ? "-utf16" : ""}.csv`;
  // UTF-16 LE with its byte-order mark, as Excel's "Unicode text" writes it
  const bytes = utf16 ? Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from(text, "utf16le")]) : Buffer.from(text, "utf8");
  return { seed, name, bytes, euro, utf16, dateStyle, key };
}

module.exports = { genFile, mulberry32 };
