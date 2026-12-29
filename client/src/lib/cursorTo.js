// cursorTo.js · FIX-192. PUT THE CURSOR WHERE THE NEXT THING IS TYPED.
//
// Save switches its own button off, and a button that is switched off drops the cursor on the floor: the browser gives it
// to the page, and the next name she types is lost. cursorTo(() => box) says where it goes next. It moves once that box
// is drawn and usable, so it can be asked for before the save has finished drawing.
import { useCallback, useEffect, useRef, useState } from "react";

export function useCursorTo() {
  const next = useRef(null), [, redraw] = useState(0);
  useEffect(() => {
    if (!next.current) return;
    const el = next.current();
    if (el && el.disabled) return;   // still saving: this runs again when it is drawn usable
    next.current = null;
    if (el && el.isConnected) el.focus();
  });
  return useCallback(where => { next.current = where; redraw(n => n + 1); }, []);
}
