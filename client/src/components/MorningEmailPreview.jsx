// TIDY-1 · Settings → Your email → the daily email, seen and tested.
// "Preview today's email" shows exactly what the morning tick would send her,
// rendered by the server's one builder (server/mail/morningBrief.js).
// "Send me a test" sends that email, marked [Test], to her own sign-in address
// only, at most 3 a day. "Last sent" is the last real morning email.
import { useState, useEffect } from "react";
import { T } from "./shared";
import { apiFetch } from "../api";
import { errorMessage } from "../lib/domainError";
import { displayDateTime } from "../../../shared/displayDate.js";
import { countLabel } from "../../../shared/countWords.js";

const btn = { background: "none", border: "1px solid " + T.bg3, borderRadius: 10, padding: "8px 14px", fontSize: 13.5, fontWeight: 700, color: T.greenText, cursor: "pointer", fontFamily: "inherit" };

// FLOWS-9 (W-1112-Volunteers-19): with the email off, the preview says it is a
// preview and puts the switch beside it (`onTurnOn`, Settings' own).
export function MorningEmailPreview({ onTurnOn, isOn } = {}) {
  const [d, setD] = useState(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const load = () => apiFetch("/me/morning-email").then(setD).catch(e => setNote(errorMessage(e, "Today's email did not load.")));
  useEffect(() => { load(); }, [isOn]);   // FLOWS-9: re-read when the switch moves

  async function preview() {
    if (open) { setOpen(false); return; }
    setBusy("preview"); setNote("");
    await load(); setOpen(true); setBusy("");
  }
  async function test() {
    setBusy("test"); setNote("");
    try {
      const r = await apiFetch("/me/morning-email/test", { method: "POST", body: "{}" });
      setNote(`Sent to ${r.to}. ${r.testsLeft === 0 ? "That was your last test today." : `${countLabel(r.testsLeft, "more test", "more tests")} today.`}`);
      setD(x => x && { ...x, testsLeft: r.testsLeft });
    } catch (e) { setNote(errorMessage(e, "The test didn't send.")); }
    finally { setBusy(""); }
  }

  const last = d && d.lastSent;
  return (
    <div data-testid="morning-preview" style={{ borderTop: "1px solid " + T.hair, paddingTop: 12, marginTop: 4 }}>
      <div data-testid="morning-last-sent" style={{ fontSize: 13, color: T.ink3, marginBottom: 10 }}>
        {!d ? " " : last
          ? <>Last sent {displayDateTime(last.at)}, with {countLabel(last.items, "item", "items")}.</>
          : "No morning email has been sent to you yet."}
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <button type="button" data-testid="morning-preview-btn" onClick={preview} disabled={busy === "preview"} style={btn}>
          {open ? "Hide the preview" : "Preview today's email"}</button>
        <button type="button" data-testid="morning-test-btn" onClick={test} disabled={busy === "test" || (d && d.testsLeft === 0)} style={btn}>
          Send me a test</button>
        {d && <span style={{ fontSize: 12, color: T.ink3 }}>Goes only to {d.to}. Up to {d.testsADay} a day.</span>}
      </div>
      {note && <div role="status" data-testid="morning-note" style={{ fontSize: 13, color: T.ink, marginTop: 8 }}>{note}</div>}
      {open && d && (
        <div style={{ marginTop: 12 }}>
          {d.whyWords && <div data-testid="morning-why" style={{ fontSize: 13, color: T.brassText, marginBottom: 8 }}>{d.whyWords}</div>}
          {d.why === "opted_out" && onTurnOn && (
            <button type="button" data-testid="morning-turn-on" onClick={onTurnOn}
              style={{ ...btn, background: T.greenDk, color: T.onFill, border: "none", marginBottom: 10 }}>Turn on the morning email</button>
          )}
          <div style={{ fontSize: 13, color: T.ink, marginBottom: 6 }}><b>Subject:</b> {d.subject}</div>
          <iframe title="Today's morning email" data-testid="morning-frame" sandbox="" srcDoc={d.html}
            style={{ width: "100%", height: 480, border: "1px solid " + T.bg3, borderRadius: 10, background: T.onFill }} />
        </div>
      )}
    </div>
  );
}
