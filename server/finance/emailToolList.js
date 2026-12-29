// server/finance/emailToolList.js · FIX-208. A WHOLE LIST FROM THE EMAIL TOOL, OR A PLAIN "NOT ALL OF IT".
//
// Who asked to stop, whose address stopped working and who is on the list are read here, a page at a time. Reading stopped at the
// first 1,000 in Mailchimp and 10,000 in Constant Contact, and looked finished. It is finished only when the tool itself says so:
//   · Mailchimp: as many as its own total. The list moves while it is read: somebody near the front who signs up again shifts
//     everybody behind them up one, and the next page would skip a person. So it is asked for oldest change first, where somebody new
//     lands at the end, and each page starts OVERLAP before the last one ended and has to hold the address the last one ended with.
//     If it doesn't, the list is started again, three times at most.
//   · Constant Contact: no link to a next page. It gives no total and no order, so that check can't be made there. Somebody a shift
//     skipped is read the next night.
// Nothing here knows what a row means. Each page is handed over as it arrives, so what was read is kept whatever comes after.
"use strict";

const PAGE = 1000, OVERLAP = 100, MAX_PAGES = 400, GOES = 3;   // 1,000 is the most Mailchimp gives in one page
const low = v => String(v == null ? "" : v).trim().toLowerCase();

// Constant Contact pages with `_links.next.href`, which it sends either whole ("https://api.cc.email/v3/contacts?cursor=…") or from
// the root ("/v3/…"). Either way the part after the version is the path the fetcher appends.
const nextHref = body => (body && body._links && body._links.next && body._links.next.href) || null;
function ccNextPath(body) {
  const m = /\/v3(\/.*)$/.exec(String(nextHref(body) || ""));
  return m ? m[1] : null;
}

/**
 * @param provider "mailchimp" or "constantcontact"
 * @param path     the listing, with a "?" and its filters, and no page in it
 * @param fields   Mailchimp only: the members' fields wanted, beside their id and address
 * @param ask      path -> the tool's answer, or a throw
 * @param take     rows -> saved, before the next page is asked for. No row comes twice
 * @param withinMs stop after this long (somebody is waiting for the answer)
 * @returns { finished, why, error, read }: `why` when it isn't finished is "slow" (the tool asked for a pause), "failed" (`error` says
 *          how), "moved" (the list changed under every try) or "endless" (it never said that was all). `read`: how many rows came.
 */
async function readList({ provider, path, fields = [], ask, take, withinMs = Infinity }) {
  const began = Date.now(), had = new Set();
  let pages = 0;
  const stop = (why, error = null) => ({ finished: why === null, why, error, read: had.size });
  const spent = () => pages >= MAX_PAGES || Date.now() - began > withinMs;
  const page = async p => {
    pages++;
    try { return { body: await ask(p) }; } catch (e) { return { stopped: stop(e.status === 429 ? "slow" : "failed", e) }; }
  };
  const give = async (rows, keys) => {
    const fresh = [];
    rows.forEach((r, i) => { if (!had.has(keys[i])) { had.add(keys[i]); fresh.push(r); } });
    if (fresh.length) await take(fresh);
  };

  if (provider !== "mailchimp") {
    for (let next = path; ;) {
      if (spent()) return stop("endless");
      const { body, stopped } = await page(next);
      if (stopped) return stopped;
      const before = had.size, rows = body.contacts;
      await give(rows, rows.map((c, i) => c.contact_id || low(c.email_address && c.email_address.address) || `${pages}:${i}`));
      if (!nextHref(body)) return stop(null);
      if (had.size === before) return stop("endless");   // a page with nobody new that still offers another
      next = ccNextPath(body);
      if (!next) { const e = new Error("The link to the next page isn't one Steward can follow."); e.status = 502; e.fromTool = true; return stop("failed", e); }
    }
  }

  const wanted = ["id", "email_address", ...fields].map(f => `members.${f}`).join(",");
  for (let go = 1; go <= GOES; go++) {
    // The last try is read to its end even when it loses its place, so whoever can be saved is. It still isn't finished.
    const seen = new Set(), lastGo = go === GOES;
    let last = null, offset = 0, lost = false;
    for (;;) {
      if (spent()) return stop("endless");
      const { body, stopped } = await page(`${path}&count=${PAGE}&offset=${offset}&sort_field=last_changed&sort_dir=ASC&fields=${wanted},total_items`);
      if (stopped) return stopped;
      const rows = body.members, keys = rows.map((m, i) => m.id || low(m.email_address) || `${offset + i}`);
      if (last !== null && !keys.includes(last)) { if (!lastGo) break; lost = true; }   // it moved further than the overlap
      await give(rows, keys);
      const before = seen.size, end = offset + rows.length;
      for (const k of keys) seen.add(k);
      const total = typeof body.total_items === "number" ? body.total_items : Infinity;   // no total: it never said that was all
      if (end >= total) { if (!lost && seen.size >= total) return stop(null); break; }   // fewer people than it says it has: one was skipped
      if ((seen.size === before && !lost) || rows.length <= OVERLAP) return stop("endless");
      last = keys[keys.length - 1]; offset = end - OVERLAP;
    }
  }
  return stop("moved");
}

module.exports = { readList, ccNextPath };
