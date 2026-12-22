// volunteers/VolunteerPagesTop.jsx · DONOR-2 item 6 (F10). THE VOLUNTEERS SCREEN'S WAY IN TO ITS PAGES.
//
// One read (GET /public-pages/volunteers, server/give/volunteerEntry.js) and three parts:
//   the header buttons   Sign-up page and Hours page, each straight into the editor
//   the decision         (WHY-1) a name, a reason whose numbers open their rows, one step;
//                        "Text the 5" opens a draft: the words and the names and mobiles
//                        to copy. Steward sends no texts, so nothing goes out from here.
//   the two cards        the sign-up page (Edit page, Copy link, QR for the door) and the
//                        hours page (Edit page on its hours tab, Confirmation email)
// With no volunteer page yet, every button that needs one offers to make it instead
// (POST /giving-pages, the one page-creation path), so no button is ever dead.
import { useState, useEffect, useCallback } from "react";
import { apiFetch } from "../../api";
import { T } from "../shared";
import { Figure } from "../Figure";
import { useChanged } from "../../lib/changes";
import { errorMessage } from "../../lib/domainError";
import { CopyLinkButton } from "../fundraising/CampaignPages";
import PageCard from "../publicPages/PageCard";
import { useHeroPhoto } from "../../lib/orgPhoto";
import { usePageCards } from "../publicPages/PagePicture";
import { downloadQr } from "./doorQr";

const BACK = "/app/volunteers";
const btn = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 8, padding: "7px 13px", fontSize: 13, fontWeight: 700, color: T.ink, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" };
const link = { background: "none", border: "none", padding: 0, fontSize: 13, fontWeight: 700, color: T.greenText, cursor: "pointer", fontFamily: "inherit", textDecoration: "none" };
const cardStyle = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 16, padding: 16, minWidth: 0 };
const fig = (f, kind = "count") => f ? <Figure variant="inline" kind={kind} value={f.value} label={f.label} source={f.source} why={false} /> : null;

function Draft({ draft, onClose }) {
  const [copied, setCopied] = useState("");
  const withNumber = draft.people.filter(p => p.mobile || p.phone);
  const numbers = withNumber.map(p => p.mobile || p.phone).join(", ");
  const copy = async (what, text) => {
    try { await navigator.clipboard.writeText(text); setCopied(what); setTimeout(() => setCopied(""), 1800); }
    catch { window.prompt("Copy this", text); }
  };
  return (
    <div data-testid="vol-text-draft" style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 16, padding: 16, marginBottom: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
        <div style={{ fontSize: 14.5, fontWeight: 700, color: T.ink }}>A text to send from your phone</div>
        <button type="button" style={link} onClick={onClose}>Close</button>
      </div>
      <div style={{ fontSize: 12.5, color: T.ink3, margin: "4px 0 10px" }}>{draft.note}</div>
      <textarea readOnly value={draft.words} rows={3} aria-label="The text"
        style={{ width: "100%", boxSizing: "border-box", border: "1px solid " + T.bg3, borderRadius: 8, padding: 10, fontSize: 13.5, fontFamily: "inherit", color: T.ink, background: T.white, resize: "vertical" }} />
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", margin: "8px 0 12px" }}>
        <button type="button" style={btn} onClick={() => copy("words", draft.words)}>{copied === "words" ? "Copied" : "Copy the words"}</button>
        {numbers && <button type="button" style={btn} onClick={() => copy("numbers", numbers)}>{copied === "numbers" ? "Copied" : `Copy ${withNumber.length === 1 ? "the number" : `the ${withNumber.length} numbers`}`}</button>}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(min(240px,100%),1fr))", gap: "4px 16px" }}>
        {draft.people.map(p => (
          <div key={p.id} style={{ fontSize: 13, color: T.ink2, display: "flex", justifyContent: "space-between", gap: 8, borderBottom: "1px solid " + T.hair, padding: "4px 0" }}>
            <span style={{ fontWeight: 600, color: T.ink }}>{p.name}</span>
            <span style={{ color: p.mobile || p.phone ? T.ink2 : T.ink3 }}>{p.mobile ? p.mobile : p.phone ? `${p.phone} (phone)` : "No number on file"}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function VolunteerPagesTop({ isReadOnly, onNavigate, onAddShift }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState(null);
  const load = useCallback(() => {
    apiFetch("/public-pages/volunteers").then(d => { setData(d); setErr(""); })
      .catch(e => setErr(errorMessage(e, "Your volunteer pages did not load. Try again in a moment.")));
  }, []);
  useEffect(() => { load(); }, [load]);
  useChanged(["org", "volunteer", "person"], load);

  const signup = data && data.signup, hours = data && data.hours, d = data && data.decision;
  const go = href => { window.location.href = href; };
  const pages = usePageCards("volunteers", ["org", "volunteer"]);   // FIX-68: the page itself, drawn
  const cardOf = id => pages.cards.find(c => c.id === id) || null;
  // The hours page is the volunteer's own, opened from the link in each shift reminder, so it has no
  // address of its own to view; its picture is the sign-up page's look with the hours words.
  const own = (signup && cardOf(signup.id)) || null, heroPhoto = useHeroPhoto();   // COMMS-4: no sign-up page yet, so the org's photo (lib/orgPhoto.js): never a black box
  const hoursCard = data ? { id: "hours", title: "Log your hours", status: own ? own.status : "draft", statusWords: own ? own.statusWords : "Not made yet", why: own ? own.why : "It is made with your sign-up page.",
    edit: hours && hours.edit, view: null, picture: { ...((own && own.picture) || { look: "evening", photo: heroPhoto }), headline: "Log your hours", lede: "Tell us when you served. It takes a minute.", cta: "Log hours" } } : null;
  const makeRow = () => apiFetch("/giving-pages", { method: "POST", body: JSON.stringify({ title: "Volunteer with us", page_kind: "volunteer" }) });
  // No page yet: make one through the one creation path, then open it in the editor.
  const make = async (tab) => {
    if (isReadOnly) return;
    setBusy(true); setErr("");
    try {
      const row = await apiFetch("/giving-pages", { method: "POST", body: JSON.stringify({ title: "Volunteer with us", page_kind: "volunteer" }) });
      if (row && row.id) go(`/portal-editor?page=${encodeURIComponent(row.id)}${tab ? "&tab=" + tab : ""}&back=${encodeURIComponent(BACK)}`);
    } catch (e) { setErr(errorMessage(e, "The page could not be made. Try again in a moment.")); }
    setBusy(false);
  };
  // A press before the pages have loaded waits for them: "not loaded yet" is never "not made yet" (FIX-68).
  const open = async tab => {
    let now = data;
    if (!now) {
      setBusy(true); setErr("");
      try { now = await apiFetch("/public-pages/volunteers"); setData(now); }
      catch (e) { setErr(errorMessage(e, "Your volunteer pages did not load. Try again in a moment.")); setBusy(false); return; }
      setBusy(false);
    }
    const page = tab === "hours" ? now.hours : now.signup;
    if (page && page.edit) return go(page.edit);
    if (isReadOnly) return setErr("This page isn't made yet, and your role can open pages but not make one.");
    return make(tab);
  };
  const openSignup = () => open();
  const openHours = () => open("hours");
  const openConfirmation = async () => {
    const c = hours && hours.confirmation;
    if (!c) return;
    if (c.templateId) { onNavigate && onNavigate("communications", { subtab: "templates", templateId: c.templateId, back: BACK }); return; }
    setBusy(true); setErr("");
    try {
      const r = await apiFetch("/email-templates", { method: "POST", body: JSON.stringify({ starterKey: c.starterKey }) });
      const id = (r && r.template && r.template.id) || (r && r.id);
      onNavigate && onNavigate("communications", { subtab: "templates", templateId: id, back: BACK });
    } catch (e) { setErr(errorMessage(e, "The email could not be opened.")); }
    setBusy(false);
  };
  const [qrErr, setQrErr] = useState("");
  const qr = async () => {
    setQrErr("");
    try { await downloadQr(signup.link, `${signup.title || "volunteer-page"} QR.png`); }   // saveFile says on screen what happened
    catch { setQrErr("The QR code could not be made. Copy the link instead."); }
  };
  const step = d && d.step;
  const runStep = () => {
    if (!step) return;
    if (step.kind === "text") setDraft(draft ? null : step.draft);
    else if (step.kind === "make") make();
    else if (step.kind === "shift") onAddShift && onAddShift();
    else if (step.kind === "edit" && step.href) go(step.href);
  };
  const stepWrites = step && step.kind === "make";

  return (
    <div data-testid="vol-pages-top" style={{ marginBottom: 6 }}>
      <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", flexWrap: "wrap", marginTop: -8, marginBottom: 12 }}>
        <button type="button" data-testid="vol-signup-page-btn" style={btn} disabled={busy || (!!data && !signup && isReadOnly)} title={busy ? "Opening" : data && !signup && isReadOnly ? "Your role can open pages but not make one" : undefined} onClick={openSignup}>Sign-up page</button>
        <button type="button" data-testid="vol-hours-page-btn" style={btn} disabled={busy || (!!data && !signup && isReadOnly)} title={busy ? "Opening" : data && !signup && isReadOnly ? "Your role can open pages but not make one" : undefined} onClick={openHours}>Hours page</button>
      </div>
      {err && <div role="alert" style={{ fontSize: 13, color: T.ink, marginBottom: 8 }}>{err}</div>}
      {d && d.parts && d.parts.length > 0 && (
        <div data-testid="vol-decision" style={{ background: T.inkFill, color: T.onFill, borderRadius: 16, padding: "16px 20px", marginBottom: 14, display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
          <div style={{ flex: "1 1 320px", fontSize: 14.5, lineHeight: 1.55, minWidth: 0 }}>
            {d.parts.map((p, i) => p.figure ? <span key={i} style={{ fontWeight: 700 }}>{fig(p.figure)}</span> : <span key={i}>{p.text}</span>)}
          </div>
          {step && step.kind === "copy" ? <CopyLinkButton href={step.link} label={step.label} testid="vol-decision-step" style={{ ...btn, background: T.greenDk, color: T.onFill, border: "none" }} />
            : step && (!stepWrites || !isReadOnly) && (
              <button type="button" data-testid="vol-decision-step" disabled={busy} title={busy ? "Opening" : undefined} onClick={runStep}
                style={{ ...btn, background: T.greenDk, color: T.onFill, border: "none" }}>{step.label}</button>
            )}
        </div>
      )}
      {draft && <Draft draft={draft} onClose={() => setDraft(null)} />}
      {data && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(380px,100%),1fr))", gap: 14, marginBottom: 14 }}>
          <div data-testid="vol-signup-card" data-page-status={signup ? signup.status : "none"} style={cardStyle}>
            <div style={{ fontSize: 13, fontWeight: 700, color: T.ink3, marginBottom: 10 }}>Volunteer sign-up page</div>
            {signup ? (
              <PageCard card={cardOf(signup.id)} brand={pages.brand} isReadOnly={isReadOnly} back={BACK}>
                <div style={{ fontSize: 13, color: T.ink2, marginTop: 12 }}>
                  {signup.shifts} {signup.shifts === 1 ? "shift" : "shifts"} · {fig(signup.open)} open {signup.open && signup.open.value === 1 ? "place" : "places"} · {fig(signup.signups)} {signup.signups && signup.signups.value === 1 ? "sign-up" : "sign-ups"} from the page
                </div>
                {signup.note && signup.status !== "draft" && <div style={{ fontSize: 12.5, color: T.ink3, marginTop: 4 }}>{signup.note}</div>}
                {signup.link && <div style={{ display: "flex", gap: 14, flexWrap: "wrap", marginTop: 10 }}>
                  <CopyLinkButton href={signup.link} testid="vol-signup-copy" />
                  <button type="button" data-testid="vol-signup-qr" style={link} onClick={qr}>QR for the door</button>
                </div>}
                {qrErr && <div role="alert" style={{ fontSize: 12.5, color: T.ink, marginTop: 6 }}>{qrErr}</div>}
              </PageCard>
            ) : (
              <>
                <div style={{ fontSize: 13, color: T.ink2 }}>No sign-up page yet. Make one, and people can pick a shift themselves; each sign-up lands here.</div>
                {!isReadOnly && <button type="button" data-testid="vol-signup-make" style={{ ...btn, marginTop: 10 }} disabled={busy} title={busy ? "Making the page" : undefined} onClick={() => make()}>{busy ? "Making…" : "Make the sign-up page"}</button>}
              </>
            )}
          </div>
          <div data-testid="vol-hours-card" style={cardStyle}>
            <div style={{ fontSize: 13, fontWeight: 700, color: T.ink3, marginBottom: 10 }}>Hours page</div>
            <PageCard card={hoursCard} brand={pages.brand} isReadOnly={isReadOnly} onEdit={hours && hours.edit ? () => go(hours.edit) : null} make={makeRow} back={BACK}
              editLabel={hours && hours.edit ? "Edit page" : "Make the page"} noView="Volunteers open it from their own link.">
              <div style={{ fontSize: 13, color: T.ink2, marginTop: 12 }}>{fig(hours && hours.figure)} {hours && hours.figure ? hours.figure.label : ""}</div>
              <div style={{ fontSize: 12.5, color: T.ink3, marginTop: 4 }}>{hours && hours.note}</div>
              <div style={{ display: "flex", gap: 14, flexWrap: "wrap", marginTop: 10 }}>
                {hours && hours.confirmation && (
                  <button type="button" data-testid="vol-confirmation-email" data-thank-you={hours.confirmation.on ? "on" : "off"} style={link}
                    disabled={busy || (!hours.confirmation.templateId && isReadOnly)} title={busy ? "Opening" : !hours.confirmation.templateId && isReadOnly ? "Your role can read emails but not make one" : undefined} onClick={openConfirmation}>
                    {hours.confirmation.on ? "Confirmation email" : "Confirmation email: off"}
                  </button>
                )}
              </div>
            </PageCard>
          </div>
        </div>
      )}
    </div>
  );
}
