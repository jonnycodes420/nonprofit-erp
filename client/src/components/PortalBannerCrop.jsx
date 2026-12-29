// components/PortalBannerCrop.jsx · split from PortalBanner.jsx (FIX-165), unchanged, so the page editor downloads the
// crop control only when she has a photo to crop.
import { useState, useRef, useEffect } from "react";
import { resolveAssetUrl } from "../lib/assetUrl";
import { BANNER_SCRIM } from "../lib/portalScrim";
import { ratioValue, cropFor, zoomCenterFromCrop, cropImgStyle } from "../lib/portalCrop";
import { PAL, bannerImgStyle } from "./PortalBanner";
export { PORTAL_CAMPAIGN_HERO_RATIO, PORTAL_IMPACT_PHOTO_RATIO } from "./PortalBanner";   // the boxes it is used for

// PortalBannerCrop — BUILD-61 crop control. A fixed-ratio viewport (the slot)
// showing the image through the SAME render (bannerImgStyle/cropImgStyle) the
// donor gets, so what you see IS the output (preview == render, by reuse). Drag
// to move; slider or scroll wheel to zoom; the crop is ratio-locked to the slot.
// Non-destructive: it emits a normalized {x,y,w,h} rect against the original —
// the bytes are never touched. Emits null to clear back to the focal fallback.
export default function PortalBannerCrop({ url, crop, focal, onChange, bandColor, ratio = "1200 / 300", radius = 10 }) {
  const slotAR = ratioValue(ratio);
  const [natAR, setNatAR] = useState(null);
  const [zoom, setZoom] = useState(1);
  const [center, setCenter] = useState({ cx: focal?.x ?? 0.5, cy: focal?.y ?? 0.5 });
  const vpRef = useRef(null);
  const dragRef = useRef(null);
  const initedRef = useRef(false);

  // Adopt an existing stored crop once the natural aspect is known.
  useEffect(() => {
    if (natAR && crop && !initedRef.current) {
      const zc = zoomCenterFromCrop(crop, natAR, slotAR);
      setZoom(zc.zoom); setCenter(zc.center); initedRef.current = true;
    }
  }, [natAR, crop, slotAR]);

  const cur = natAR ? cropFor(zoom, center, natAR, slotAR) : null;

  function emit(next) { onChange && onChange(next); }
  function onImgLoad(e) {
    const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
    if (w && h) setNatAR(w / h);
  }
  function moveBy(dxPx, dyPx) {
    const vp = vpRef.current; if (!vp || !cur) return;
    const r = vp.getBoundingClientRect();
    const ncx = Math.min(1, Math.max(0, center.cx - (dxPx / r.width) * cur.w));
    const ncy = Math.min(1, Math.max(0, center.cy - (dyPx / r.height) * cur.h));
    const nc = { cx: ncx, cy: ncy };
    setCenter(nc);
    emit(cropFor(zoom, nc, natAR, slotAR));
  }
  function onPointerDown(e) {
    if (!cur) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragRef.current = { x: e.clientX, y: e.clientY };
  }
  function onPointerMove(e) {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.x, dy = e.clientY - dragRef.current.y;
    dragRef.current = { x: e.clientX, y: e.clientY };
    moveBy(dx, dy);
  }
  function onPointerUp(e) { dragRef.current = null; e.currentTarget.releasePointerCapture?.(e.pointerId); }
  function setZoomTo(z) {
    const nz = Math.min(5, Math.max(1, z));
    setZoom(nz);
    if (natAR) emit(cropFor(nz, center, natAR, slotAR));
  }

  return (
    <div>
      <div
        ref={vpRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onWheel={e => { setZoomTo(zoom + (e.deltaY < 0 ? 0.2 : -0.2)); }}
        style={{ position: "relative", width: "100%", aspectRatio: ratio, background: bandColor || "var(--pt-primary, "+PAL.portalGreen+")", overflow: "hidden", borderRadius: radius, cursor: dragRef.current ? "grabbing" : "grab", touchAction: "none" }}
      >
        {url && <img src={resolveAssetUrl(url)} alt="" onLoad={onImgLoad} draggable={false}
          style={cur ? cropImgStyle(cur) : bannerImgStyle(focal)} />}
        <div aria-hidden="true" style={{ position: "absolute", inset: 0, background: BANNER_SCRIM, pointerEvents: "none" }} />
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 8 }}>
        <span style={{ fontSize: 11, color: PAL.muted }}>Zoom</span>
        <input type="range" min="1" max="5" step="0.05" value={zoom} onChange={e => setZoomTo(parseFloat(e.target.value))} style={{ flex: 1 }} aria-label="Zoom the crop" />
        <button type="button" onClick={() => { initedRef.current = true; setZoom(1); setCenter({ cx: focal?.x ?? 0.5, cy: focal?.y ?? 0.5 }); emit(null); }}
          style={{ fontSize: 11, color: PAL.muted, background: "none", border: "1px solid "+PAL.muted, borderRadius: 6, padding: "3px 8px", cursor: "pointer" }}>
          Reset
        </button>
      </div>
      <div style={{ fontSize: 11, color: PAL.muted, marginTop: 4, lineHeight: 1.4 }}>
        Drag to move, scroll or use the slider to zoom. This is exactly what donors see. Reset returns to the whole picture.
      </div>
    </div>
  );
}
