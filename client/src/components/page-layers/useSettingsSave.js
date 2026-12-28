// page-layers/useSettingsSave.js · FIX-165. THE PAGE EDITOR SAVES WHAT SHE CHANGED.
//
// The editor saves a page's settings by itself, a second after each pause. It used to send all of them as they stood on
// her screen, so an editor left open while the fund was set in Settings put the old fund back with the next word she
// typed. Now a save sends the difference from the server's last answer (lib/onlyChanged.js), and what changed elsewhere
// is taken from its reply, on the screen and in the steps Undo keeps. Saves go one at a time, so the difference is
// always from an answer that has arrived.
//
// ds:      a ref to the settings on her screen now
// show(s): put these settings on the screen
// undo:    usePageUndo's result, in a ref (it is made after this)
import { useCallback, useRef } from "react";
import { apiFetch } from "../../api";
import { settingsToSend, catchUp, notSent } from "../../lib/onlyChanged";
import { keepTyped } from "../../lib/keepTyped";

export function useSettingsSave({ url, ds, show, undo }) {
  const known = useRef(null);                     // the server's last answer, its words as she typed them
  const line = useRef(Promise.resolve());
  const waiting = useRef(0);
  const send = useCallback(() => {
    const go = async () => {
      const was = known.current, { imageData, ...rest } = ds.current || {};
      const sent = { ...settingsToSend(was, rest), ...(imageData ? { imageData } : {}) };
      const r = await apiFetch(url, { method: "PUT", body: JSON.stringify({ settings: sent }) });
      const answer = r && r.draftSettings;
      if (answer) {
        const elsewhere = notSent(answer, sent);
        if (undo.current) undo.current.rebase(step => (step.ds ? { ...step, ds: keepTyped(step.ds, catchUp(step.ds, was, elsewhere)) } : step));
        // The server trims "Every " to "Every" and her box keeps the space, so the words are remembered as sent, or they
        // would look changed at every later save and go back over a headline set in Settings since.
        known.current = keepTyped(rest, answer);
        const next = keepTyped(ds.current, catchUp(ds.current, was, answer));
        if (imageData && next.imageData === imageData) { delete next.imageData; next.imageUrl = answer.imageUrl; }   // stored: it has an address now
        show(next);
      }
      return r;
    };
    waiting.current++;
    const p = line.current.then(go).finally(() => { waiting.current--; });
    line.current = p.catch(() => {});
    return p;
  }, [url, ds, show, undo]);
  return { send, saving: () => waiting.current > 0, knownIs: s => { known.current = s; } };
}
