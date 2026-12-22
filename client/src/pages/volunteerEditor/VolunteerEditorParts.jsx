// client/src/pages/volunteerEditor/VolunteerEditorParts.jsx · DONOR-2 item 4. THE VOLUNTEER PAGE'S EDITOR TABS.
//
// A volunteer page has three things to look at: the sign-up page, the hours
// page a volunteer logs from (phone first), and the confirmation email. The
// first two draw in the editor's middle; the email belongs to Communications,
// so its tab opens it there (the template Public pages names for volunteer
// pages, or its starter when none is on yet).
import { useState, useEffect } from "react";
import { apiFetch } from "../../api";
import { T } from "../../components/shared";
import { editTemplateHref } from "../../lib/appUrls";
import { errorMessage } from "../../lib/domainError";

const TABS = [{ id: "signup", label: "Sign-up page" }, { id: "hours", label: "Hours page" }, { id: "email", label: "Confirmation email" }];

// tab: "signup" | "hours"; onTab(id); thankYou: the page's row's thankYou from GET /public-pages.
export function VolunteerTabs({ tab, onTab, thankYou }) {
  const [err, setErr] = useState("");
  const openEmail = async () => {
    setErr("");
    try {
      let id = thankYou && thankYou.templateId;
      if (!id && thankYou && thankYou.starterKey) {
        const r = await apiFetch("/email-templates", { method: "POST", body: JSON.stringify({ starterKey: thankYou.starterKey }) });
        id = (r && r.template && r.template.id) || (r && r.id);
      }
      if (!id) { setErr("There is no confirmation email to open yet. Turn one on in Communications."); return; }
      window.location.assign(editTemplateHref(id, window.location.pathname + window.location.search));
    } catch (e) { setErr(errorMessage(e, "The email could not be opened.")); }
  };
  return (
    <div data-testid="volunteer-editor-tabs" style={{ display: "flex", alignItems: "center", gap: 4, padding: "8px 16px", borderBottom: "1px solid " + T.bg3, background: T.white, flexWrap: "wrap" }}>
      {TABS.map(t => {
        const on = tab === t.id;
        return (
          <button key={t.id} type="button" data-testid={"volunteer-tab-" + t.id} aria-pressed={on}
            onClick={() => (t.id === "email" ? openEmail() : onTab(t.id))}
            style={{ border: "none", background: on ? T.bg : "transparent", color: on ? T.ink : T.ink3, fontWeight: 700, fontSize: 13, padding: "7px 12px", borderRadius: 8, cursor: "pointer", fontFamily: "inherit" }}>
            {t.label}{t.id === "email" ? " ↗" : ""}
          </button>
        );
      })}
      {err && <span role="alert" style={{ fontSize: 12.5, color: T.ink3, marginLeft: 8 }}>{err}</span>}
    </div>
  );
}

// The hours page as a volunteer sees it on a phone. Read only: drawn in a
// sandboxed frame (no scripts, no form posts) (GET /volunteer-hub/hours-preview).
export function HoursPreview() {
  const [got, setGot] = useState(null);
  useEffect(() => {
    let live = true;
    apiFetch("/volunteer-hub/hours-preview").then(r => { if (live) setGot(r || {}); }).catch(e => { if (live) setGot({ sentence: errorMessage(e, "The hours page could not be drawn.") }); });
    return () => { live = false; };
  }, []);
  if (!got) return <div style={{ padding: 40, color: T.ink3, fontSize: 13 }}>Drawing the hours page…</div>;
  return (
    <div data-testid="hours-preview" style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12, padding: "24px 16px", width: "100%" }}>
      <p style={{ margin: 0, fontSize: 12.5, color: T.ink3, maxWidth: 420, textAlign: "center", lineHeight: 1.5 }}>{got.sentence}</p>
      {got.html && (
        <iframe title="Hours page" sandbox="allow-same-origin" srcDoc={got.html} data-testid="hours-preview-frame"
          style={{ width: 390, maxWidth: "100%", height: 760, border: "1px solid " + T.bg3, borderRadius: 24, background: T.onFill }} />
      )}
    </div>
  );
}
