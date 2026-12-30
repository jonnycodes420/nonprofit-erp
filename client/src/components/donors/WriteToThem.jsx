// donors/WriteToThem.jsx · FIX-184 item 2. THE DRAFT SHE WAS READING, READY TO PASTE.
//
// Home's "Write to them" opens the person with this window over them: the words from This week's five, and only
// those. No email is asked of the AI unless she presses "Write a different one"; her draft stays until the new one
// is here, and stays with a sentence if none comes. "Copied" belongs to one draft: it is said only of the words
// that are on the clipboard. Nothing here sends.
import { useState } from "react";
import { rethrowProgrammerError } from "../../lib/domainError";
import { AIPanel, Modal, T } from "../shared";

const LINK = { background: "none", border: "none", padding: 0, color: T.greenText, fontWeight: 700, textDecoration: "underline dotted", cursor: "pointer", fontFamily: "inherit", fontSize: 12 };

// `draft` is { text, copied } from Home. `onAnother` asks for a different email and answers with its words, or ""
// when none came; it is null when AI is off or she can only view.
export function WriteToThem({ name, draft, onAnother, onClose }) {
  const [now, setNow] = useState({ text: draft.text, home: true });
  const [copied, setCopied] = useState(draft.copied ? draft.text : null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const copy = async () => {
    const text = now.text;
    try { await navigator.clipboard.writeText(text); setCopied(text); setNote(""); }
    catch (e) { rethrowProgrammerError(e); setNote("Your browser didn't allow copying. Select the words and copy them."); }
  };
  const another = async () => {
    if (busy) return;
    setBusy(true); setNote("");
    let why = "";   // FIX-319: why none came, when the server said why
    const text = await onAnother(w => { why = w; });
    if (text) setNow({ text, home: false });
    else setNote(why || "Suggestions aren't available right now.");
    setBusy(false);
  };
  return (
    <Modal onClose={onClose} width={640} title={`Write to ${name}`}>
      <div data-testid="write-to-them">
        <AIPanel text={now.text} />
        <div style={{ fontSize: 12, color: T.ink3, marginTop: 6 }}>
          {now.home ? "The draft you read on Home." : "A different draft."} Nothing was sent: paste it into your own email.
          {" · "}<button type="button" data-testid="write-copy" style={LINK} onClick={copy}>{copied === now.text ? "Copied ✓" : "Copy the draft"}</button>
          {onAnother && <>{" · "}<button type="button" data-testid="write-another" style={{ ...LINK, cursor: busy ? "wait" : "pointer" }} disabled={busy} onClick={another}>{busy ? "Writing…" : "Write a different one"}</button></>}
        </div>
        <div role="status" style={{ fontSize: 13, color: T.ink, marginTop: note ? 8 : 0 }}>{note}</div>
      </div>
    </Modal>
  );
}
