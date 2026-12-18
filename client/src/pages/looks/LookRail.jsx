// client/src/pages/looks/LookRail.jsx · DONOR-1. THE GIVING-PAGE EDITOR'S "LOOK" SECTION.
//
// Five choices: Classic (the page as it has always been drawn) and the four
// looks. A choice patches the draft's `design.look` and nothing else, so the
// page's words, fund, amounts and photos stay exactly as they were; donors see
// it only when she presses Publish, like every other draft change.
//
// Below the choices, the look's photos: up to six from the org's own library
// (GET /media?kind=photo), in the order the look uses them (the hero when the
// page has no cover of its own, the portrait beside the form, then the tiles).
// Never a stock photo: the library holds only what the org uploaded.
import { useMemo } from "react";
import { LOOKS, LOOK_KEYS, MAX_LOOK_PHOTOS } from "../../../../shared/looks.js";
import { useMediaList } from "../../components/MediaPicker";
import { resolveAssetUrl } from "../../lib/assetUrl";
import { T } from "../../components/shared";

const row = on => ({ display: "flex", gap: 8, alignItems: "flex-start", border: "1px solid " + (on ? T.green : T.bg3), borderRadius: 8,
  padding: "7px 10px", background: on ? T.white : "transparent", cursor: "pointer", fontSize: 13 });

export default function LookRail({ design, setDesign, keeps = "words, fund, amounts and photos", who = "Donors" }) {
  const current = LOOK_KEYS.includes(design.look) ? design.look : "classic";
  const picked = useMemo(() => (Array.isArray(design.photos) ? design.photos : []), [design.photos]);
  const [lib] = useMediaList("photo");
  const items = (lib.items || []).filter(i => i.kind === "photo" && !i.removed && i.url);
  const isPicked = url => picked.some(p => p.url === url);
  const toggle = it => {
    if (isPicked(it.url)) { setDesign({ photos: picked.filter(p => p.url !== it.url) }); return; }
    if (picked.length >= MAX_LOOK_PHOTOS) return;
    setDesign({ photos: [...picked, { url: it.url, alt: it.alt || "", fx: 0.5, fy: 0.5 }] });
  };
  return (
    <div data-testid="rail-look">
      <div role="radiogroup" aria-label="Page look" style={{ display: "grid", gap: 6 }}>
        {LOOK_KEYS.map(k => (
          <label key={k} data-testid={"look-choice-" + k} style={row(current === k)}>
            <input type="radio" name="page-look" checked={current === k} onChange={() => setDesign({ look: k })} style={{ marginTop: 2 }} />
            <span><strong>{LOOKS[k].label}</strong><span style={{ display: "block", fontSize: 11.5, color: T.ink3 }}>{LOOKS[k].blurb}</span></span>
          </label>
        ))}
      </div>
      <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5, marginTop: 8 }}>
        Changing the look keeps your {keeps}. {who} see it when you publish.
      </div>
      {current !== "classic" && (
        <div style={{ marginTop: 12 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: T.ink3, marginBottom: 4 }}>Photos for this look ({picked.length} of {MAX_LOOK_PHOTOS})</div>
          {lib.loading ? <div style={{ fontSize: 12, color: T.ink3 }}>Loading your photos…</div>
            : lib.err ? <div style={{ fontSize: 12, color: T.ink3 }}>{lib.err}</div>
            : !items.length ? <div data-testid="look-photos-empty" style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5 }}>Your photo library is empty, so this look shows a calm color wash instead. Add photos in Public pages, under Brand and photos.</div>
            : (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0,1fr))", gap: 6 }}>
                {items.map(it => {
                  const on = isPicked(it.url);
                  const n = on ? picked.findIndex(p => p.url === it.url) + 1 : 0;
                  return (
                    <button key={it.id} type="button" onClick={() => toggle(it)} aria-pressed={on} aria-label={(on ? "Remove " : "Use ") + (it.alt || it.title || "this photo")}
                      data-testid="look-photo" style={{ position: "relative", padding: 0, border: "2px solid " + (on ? T.green : "transparent"), borderRadius: 8, overflow: "hidden", cursor: "pointer", aspectRatio: "1 / 1", background: T.bg3 }}>
                      <img src={resolveAssetUrl(it.thumbUrl || it.url) + "?w=240"} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                      {on && <span style={{ position: "absolute", top: 4, left: 4, background: T.green, color: T.white, borderRadius: 10, fontSize: 11, fontWeight: 700, padding: "1px 7px" }}>{n}</span>}
                    </button>
                  );
                })}
              </div>
            )}
        </div>
      )}
    </div>
  );
}
