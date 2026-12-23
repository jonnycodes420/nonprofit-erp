// home/PhotoStep.jsx · THREAD-4 item 4. PICK A PHOTO FOR YOUR HOME (the morning email carries it too; only Settings ›
// Your email says so, flows18 §5: no other screen writes a sentence about that email).
//
// The setup step: Steward's six landscapes, or one of your own (uploaded through the one media picker, so it lands in
// Brand and photos), or Skip. Skip keeps a landscape: the one the morning email already shows becomes Home's too, so the
// step is done and Home and the email match. Every choice is POST /org/home-photo, the route Change photo uses (admins only).
import { lazy, Suspense, useState } from "react";
import { apiFetch } from "../../api";
import { useLiveRead } from "../../lib/liveRead";
import { retryImport } from "../../lib/lazyRetry";
import { setOrgPhoto, sizedPhoto } from "../../lib/orgPhoto";
import { T, Modal } from "../shared";

const MediaPicker = lazy(() => retryImport(() => import("../MediaPicker")));
const quiet = { background: T.white, border: "1px solid " + T.ink, borderRadius: 8, padding: "8px 14px", fontSize: 13, fontWeight: 700, color: T.ink, cursor: "pointer", minHeight: 38, fontFamily: "inherit" };
const link = { background: "transparent", border: "none", padding: 0, fontSize: 13, fontWeight: 700, color: T.ink3, cursor: "pointer", fontFamily: "inherit", textDecoration: "underline", textUnderlineOffset: 3 };

export default function PhotoStep({ onClose }) {
  const [busy, setBusy] = useState(false);
  const [own, setOwn] = useState(false);
  const [err, setErr] = useState("");
  // The six landscapes and which one is the org's now; re-read when the org changes (stale2 §E2).
  const read = useLiveRead("home.photo-step", ["org"], () => apiFetch("/org/landscapes"));
  const list = read.loading ? null : ((read.data && read.data.landscapes) || []);
  const choose = async body => {
    setBusy(true); setErr("");
    try { const r = await apiFetch("/org/home-photo", { method: "POST", body: JSON.stringify(body) }); setOrgPhoto(r && r.photo); onClose(); }
    catch (e) { setErr((e && e.sentence) || "The photo didn't change. Try again in a moment."); }
    finally { setBusy(false); }
  };
  if (own) return <Suspense fallback={null}><MediaPicker kind="photo" onPick={item => { setOwn(false); choose({ mediaId: item.id }); }} onClose={() => setOwn(false)} /></Suspense>;
  return (
    <Modal onClose={onClose} width={720} align="top" title="Pick a photo for your Home"
      subtitle="It fills the top of Home. Use one of these, or one of your own.">
      <div data-testid="photo-step" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: 10 }}>
        {(list || []).map(l => (
          <button key={l.id} type="button" disabled={busy} data-landscape={l.id} onClick={() => choose({ landscape: l.id })} aria-label={l.alt}
            style={{ padding: 0, border: "1px solid " + T.bg3, borderRadius: 8, overflow: "hidden", cursor: "pointer", background: T.white, aspectRatio: "16 / 9" }}>
            <img src={l.tile || sizedPhoto(l.url, 800)} alt="" loading="lazy" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
          </button>
        ))}
      </div>
      {err && <div role="alert" style={{ marginTop: 10, fontSize: 13, color: T.ink }}>{err}</div>}
      <div style={{ display: "flex", gap: 14, alignItems: "center", justifyContent: "space-between", marginTop: 16, flexWrap: "wrap" }}>
        <button type="button" disabled={busy} onClick={() => setOwn(true)} style={quiet} data-testid="photo-step-own">Use your own photo</button>
        <button type="button" disabled={busy} onClick={() => choose({ skip: true })} style={link} data-testid="photo-step-skip">Skip, use a landscape</button>
      </div>
    </Modal>
  );
}
