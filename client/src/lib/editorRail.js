// lib/editorRail.js · HUB-1 item 4. AN EDITOR OPENS WITH THE APP'S LEFT RAIL COLLAPSED.
//
// Jonathan, 20 Dec (his screenshot of the email editor): an editor wants the width. Every editor is StewardEditor,
// which calls useEditorRail() while it is open; App reads useEditorOpen() and, while it is true, draws the rail as
// icons. The person's own choice is not touched: their saved setting (npe_sidebar_collapsed_<id>) comes back the
// moment they leave. If they open the rail again inside the editor, that sticks for the rest of that visit and is
// not saved. The page editor (/portal-editor) is a full screen of its own with no app rail, so it has nothing to fold.
import { useEffect, useState } from "react";

let open = 0;
const subs = new Set();
const tell = () => subs.forEach(f => f(open > 0));

export function useEditorRail() {
  useEffect(() => { open += 1; tell(); return () => { open -= 1; tell(); }; }, []);
}

export function useEditorOpen() {
  const [now, setNow] = useState(open > 0);
  useEffect(() => { subs.add(setNow); setNow(open > 0); return () => { subs.delete(setNow); }; }, []);
  return now;
}
