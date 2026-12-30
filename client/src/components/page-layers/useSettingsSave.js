// page-layers/useSettingsSave.js · FIX-165. THE PAGE EDITOR SAVES WHAT SHE CHANGED.
//
// The editor saves a page's settings by itself, a second after each pause. It used to send all of them as they stood on
// her screen, so an editor left open while the fund was set in Settings put the old fund back with the next word she
// typed. Now a save sends the difference from the server's last answer (lib/onlyChanged.js), and one that started from an
// older version is refused (usePageVersion.js, which also sends saves one at a time, so the difference is always from an
// answer that has arrived).
//
// version: usePageVersion's result
// ds:      a ref to the settings on her screen now
// show(s): put these settings on the screen
import { useCallback, useRef } from "react";
import { settingsToSend, catchUp } from "../../lib/onlyChanged";
import { keepTyped } from "../../lib/keepTyped";

export function useSettingsSave({ version, ds, show }) {
  const known = useRef(null);                     // the server's last answer, its words as she typed them
  const waiting = useRef(0);
  const { save } = version;
  const send = useCallback(publishing => {
    const make = () => {
      const was = known.current, { imageData, ...rest } = ds.current || {};
      const settings = { ...settingsToSend(was, rest), ...(imageData ? { imageData } : {}) };
      const took = r => {
        const answer = r && r.draftSettings;
        if (!answer) return;
        // The server trims "Every " to "Every" and her box keeps the space, so the words are remembered as sent, or they
        // would look changed at every later save.
        known.current = keepTyped(rest, answer);
        const next = keepTyped(ds.current, catchUp(ds.current, rest, answer));   // from what this save sent: an Undo made since is hers
        if (imageData && next.imageData === imageData) { delete next.imageData; next.imageUrl = answer.imageUrl; }   // stored: it has an address now
        show(next);
      };
      return { body: { settings }, took };
    };
    waiting.current++;
    return save("/settings", "PUT", make, publishing).finally(() => { waiting.current--; });
  }, [save, ds, show]);
  // Whether her screen holds something the server hasn't answered for.
  const changed = () => !!ds.current && (!!ds.current.imageData || Object.keys(settingsToSend(known.current, ds.current)).length > 0);
  return { send, changed, saving: () => waiting.current > 0, knownIs: s => { known.current = s; } };
}
