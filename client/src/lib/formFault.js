// client/src/lib/formFault.js · FIX-298. WHAT WENT WRONG, SAID TO EVERYBODY.
// A form on a page donors use keeps its refusal here, so a screen reader hears it and the cursor lands where the fix is:
//   const fault = useFault();
//   fault.say("Please give your name.", "first");      the words, and the box they are about (none: the words take the cursor)
//   <input {...fault.box("first")} />                    a component that names its ref: fault.box("amount", "inputRef")
//   fault.tell("Saved.") … {fault.told && <div {...fault.status}>{fault.told}</div>}   the same, for what went right
//   {fault.words && <div {...fault.alert}>{fault.words}</div>}
import { useCallback, useEffect, useId, useRef, useState } from "react";

// `sent` is a refusal that came back from the server to a page above this form: said the same way, once somebody has
// pressed something here (a page can also open with a line of its own, which must not take the cursor or scroll it).
export function useFault(sent = "") {
  const id = useId(), boxes = useRef({}), line = useRef(null), asked = useRef(false);
  const [now, setNow] = useState(null);
  useEffect(() => {   // after the words are drawn, so the box already points at them
    if (!now) return;
    const el = (now.box && boxes.current[now.box]) || line.current;
    if (el) el.focus();
  }, [now]);
  const say = useCallback((words, box) => { asked.current = true; setNow(words ? { words, box } : null); }, []), tell = useCallback(words => setNow(words ? { words, good: true } : null), []);
  useEffect(() => { if (sent && asked.current) say(sent); }, [sent, say]);
  return {
    words: now && !now.good ? now.words : "", told: now && now.good ? now.words : "", say, tell,
    box: (name, ref = "ref") => ({ [ref]: el => { boxes.current[name] = el; },
      ...(now && now.box === name ? { "aria-invalid": "true", "aria-describedby": id } : {}) }),
    alert: { id, role: "alert", tabIndex: -1, ref: line }, status: { role: "status", tabIndex: -1, ref: line },
  };
}

// A page's own name in the browser tab, put back when the page is left. Nothing to say yet: left alone.
export function useTabTitle(title) {
  useEffect(() => {
    if (!title) return;
    const was = document.title;
    document.title = title;
    return () => { document.title = was; };
  }, [title]);
}

// ref={focusHere}: words that replace the button just pressed take the cursor as they are drawn, once.
export const focusHere = el => { if (el) el.focus(); };

// These forms say their own refusals (noValidate), so the browser's email check is asked here: "kay@board.com," is not an address.
export const isEmail = v => {
  const s = String(v || "").trim(), box = document.createElement("input");
  box.type = "email"; box.value = s;
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s) && !box.validity.typeMismatch;
};
