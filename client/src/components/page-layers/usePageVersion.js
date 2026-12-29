// page-layers/usePageVersion.js · FIX-165. EVERY SAVE OF AN OPEN PAGE SAYS WHICH VERSION IT STARTED FROM.
//
// The server gives an open page its marks (server/give/pageVersion.js). Every save, Publish, starting point, Discard and
// Restore goes through here: one at a time, each with the marks of the answer before it. When somebody saved a newer
// version nothing is written, she is asked once whether to open it, and nothing more is sent until she does.
//
// base:    the page's address; newer: a ref to the act that puts the newer page on the screen
// save():  resolves with the answer. Rejects with STOPPED when a newer version, or a deleted page, holds it: say nothing more
import { useCallback, useMemo, useRef, useState } from "react";
import { apiFetch } from "../../api";
import { retryImport } from "../../lib/lazyRetry";

export const STOPPED = Object.assign(new Error("stopped"), { stopped: true });

export function usePageVersion({ base, newer }) {
  const marks = useRef(undefined), line = useRef(Promise.resolve()), lost = useRef({}), why = useRef(null);
  const [held, setHeld] = useState(null);   // null, "newer" or "deleted"
  const hold = (h, e) => { why.current = e && { h, e }; setHeld(h); };
  const ask = useCallback(async publishing => {
    if (!why.current || why.current.h !== "newer") return;
    const { askNewerPage } = await retryImport(() => import("./newerPage"));
    if (await askNewerPage(why.current.e, publishing)) newer.current();
  }, [newer]);

  // make() is asked when its turn comes: { body, took }. `publishing`: the caller asks, in Publish's words.
  const save = useCallback((path, method, make, publishing) => {
    const post = async (text, took) => {
      const r = await apiFetch(base + path, { method, body: text });
      delete lost.current[path];
      if (r && r.marks) marks.current = { ...marks.current, ...r.marks };
      if (took) took(r);
      return r;
    };
    const go = async () => {
      if (why.current) throw STOPPED;
      let text, took;
      try {
        // A save whose answer never came may have landed. The same one is sent first, so her own words aren't taken for somebody else's.
        const again = lost.current[path];
        if (again) { try { await post(again.text, again.took); } catch (e) { if (!e.status || e.status >= 500 || [404, 409].includes(e.status)) throw e; delete lost.current[path]; } }
        const m = make(); took = m.took; text = JSON.stringify({ ...m.body, from: marks.current });
        return await post(text, took);
      } catch (e) {
        if (e.error === "changed_elsewhere") { hold("newer", e); if (!publishing) ask(); throw STOPPED; }
        if (e.status === 404 && e.error === "not_found") { hold("deleted", e); throw STOPPED; }
        if (method === "PUT" && text && (!e.status || e.status >= 500)) lost.current[path] = { text, took };
        throw e;
      }
    };
    const p = line.current.then(go);
    line.current = p.catch(() => {});
    return p;
  }, [base, ask]);
  const act = useCallback((path, body = {}, publishing) => save(path, "POST", () => ({ body }), publishing), [save]);
  const opened = useCallback(d => { marks.current = d && d.marks; lost.current = {}; hold(null); }, []);
  return useMemo(() => ({ save, act, ask, opened, held, isHeld: () => !!why.current, isLost: path => !!lost.current[path] }), [save, act, ask, opened, held]);
}
