// client/src/pages/looks/LookRail.jsx · DONOR-1. THE GIVING-PAGE EDITOR'S "LOOK" SECTION.
//
// Four choices: Evening, Morning, Editorial and Bold. DONOR-4: a page still on
// Classic is drawn in Evening, the one giving form, and shows as Evening. A choice patches the draft's `design.look` and nothing else, so the
// page's words, fund, amounts and photos stay exactly as they were; donors see
// it only when she presses Publish, like every other draft change.
//
// Below the choices, the look's photos: the very photos the canvas, Preview and
// the live page draw, in the order the look uses them (the top when the page has
// no cover of its own, the portrait beside the form, then the tiles), one of
// Steward's included. Remove one, or choose another: Steward's, the library's, a
// new one (FIX-68; before, a chosen Steward photo was listed nowhere and drawn nowhere).
import { lazy, Suspense, useMemo, useState } from "react";
import { LOOKS, NEW_LOOKS, MAX_LOOK_PHOTOS, renderLook } from "../../../../shared/looks.js";
import { pictureSrc, focusOf } from "../../components/Picture";
import { T } from "../../components/shared";

const StockPhotoPicker = lazy(() => import("../../components/StockPhotoPicker"));
const row = on => ({ display: "flex", gap: 8, alignItems: "flex-start", border: "1px solid " + (on ? T.greenLine : T.bg3), borderRadius: 8,
  padding: "7px 10px", background: on ? T.white : "transparent", cursor: "pointer", fontSize: 13 });

export default function LookRail({ design, setDesign, keeps = "words, fund, amounts and photos", who = "Donors" }) {
  const current = renderLook(design.look);   // DONOR-4: a Classic page is drawn in the one form's look, so it shows as that
  const picked = useMemo(() => (Array.isArray(design.photos) ? design.photos : []), [design.photos]);
  const [choosing, setChoosing] = useState(null);   // null, or the place in the list the next photo takes
  const put = p => {
    const photo = { url: p.url, alt: p.alt || "", fx: p.fx ?? 0.5, fy: p.fy ?? 0.5, ...(p.stock ? { stock: true } : {}) };
    const rest = picked.filter((x, i) => i !== choosing && x.url !== photo.url);
    rest.splice(Math.min(choosing, rest.length), 0, photo);
    setDesign({ photos: rest.slice(0, MAX_LOOK_PHOTOS) }); setChoosing(null);
  };
  return (
    <div data-testid="rail-look">
      <div role="radiogroup" aria-label="Page look" style={{ display: "grid", gap: 6 }}>
        {NEW_LOOKS.map(k => (
          <label key={k} data-testid={"look-choice-" + k} style={row(current === k)}>
            <input type="radio" name="page-look" checked={current === k} onChange={() => setDesign({ look: k })} style={{ marginTop: 2 }} />
            <span><strong>{LOOKS[k].label}</strong><span style={{ display: "block", fontSize: 11.5, color: T.ink3 }}>{LOOKS[k].blurb}</span></span>
          </label>
        ))}
      </div>
      <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5, marginTop: 8 }}>
        Changing the look keeps your {keeps}. {who} see it when you publish.
      </div>
      {(

        <div style={{ marginTop: 12 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: T.ink3, marginBottom: 4 }}>Photos for this look ({picked.length} of {MAX_LOOK_PHOTOS})</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0,1fr))", gap: 6 }}>
            {picked.map((p, i) => (
              <div key={p.url} data-testid="look-photo" style={{ position: "relative", borderRadius: 8, overflow: "hidden", aspectRatio: "1 / 1", background: T.bg2 }}>
                <button type="button" onClick={() => setChoosing(i)} aria-label={`Change photo ${i + 1}${p.alt ? ": " + p.alt : ""}`} style={{ position: "absolute", inset: 0, padding: 0, border: "none", background: "none", cursor: "pointer" }}>
                  <img src={pictureSrc(p, 240)} alt="" loading="lazy" style={{ width: "100%", height: "100%", objectFit: "cover", objectPosition: focusOf(p), display: "block" }} />
                </button>
                <button type="button" data-testid="look-photo-remove" onClick={() => setDesign({ photos: picked.filter((_, k) => k !== i) })} aria-label={`Remove photo ${i + 1}`}
                  style={{ position: "absolute", top: 4, right: 4, border: "1px solid " + T.bg3, background: T.white, color: T.ink, borderRadius: 99, fontSize: 11, fontWeight: 700, padding: "1px 7px", cursor: "pointer", fontFamily: "inherit" }}>Remove</button>
              </div>
            ))}
          </div>
          {picked.length < MAX_LOOK_PHOTOS && (
            <button type="button" data-testid="look-photo-add" onClick={() => setChoosing(picked.length)}
              style={{ marginTop: 8, border: "1px solid " + T.bg3, background: T.white, color: T.ink, borderRadius: 8, padding: "6px 12px", fontSize: 12.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>{picked.length ? "Add a photo" : "Choose a photo"}</button>)}
          {choosing !== null && <Suspense fallback={null}><StockPhotoPicker onPick={put} onClose={() => setChoosing(null)} current={picked[choosing] || null} /></Suspense>}
        </div>
      )}
    </div>
  );
}
