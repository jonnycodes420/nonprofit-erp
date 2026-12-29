// tests/lib/openPage.js · A PAGE THAT NEVER LOADS SAYS WHICH ONE, WHAT WAS STILL OPEN, AND WHETHER THE SERVERS WERE ANSWERING.
// perf-app went red twice on 28 Dec with only "page.goto: Timeout 60000ms exceeded." and nothing to go on. The limit is
// the caller's and is never raised here: this only adds words to the error, and the failure still fails.
"use strict";

const answers = async url => {
  const t0 = Math.round(performance.now());
  try { const r = await fetch(url, { signal: AbortSignal.timeout(5000) }); await r.arrayBuffer(); return `${r.status} in ${Math.round(performance.now()) - t0} ms`; }
  catch (e) { return `no answer in ${Math.round(performance.now()) - t0} ms (${e.name})`; }
};

// watch(page, { app, base }) → open(url, opts, what). One per page: it follows that page's requests from the start.
function watch(page, { app, base }) {
  const waiting = new Map();
  page.on("request", r => waiting.set(r, Math.round(performance.now())));
  for (const e of ["requestfinished", "requestfailed"]) page.on(e, r => waiting.delete(r));
  return async (url, opts, what = "") => {
    try { return await page.goto(app + url, opts); }
    catch (e) {
      const now = Math.round(performance.now()), open = [...waiting].map(([r, at]) => `${r.method()} ${r.url().split("?")[0]} (${now - at} ms)`).slice(0, 12);
      const [page_, api] = await Promise.all([answers(app + "/app.html"), answers(base + "/health")]);
      throw new Error(`${url}${what ? `, ${what}` : ""}: ${String(e.message).split("\n")[0]} Still open: ${open.join(", ") || "nothing"}. Page server: ${page_}. API: ${api}.`);
    }
  };
}
module.exports = { watch };
