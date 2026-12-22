// client/src/pages/volunteerEditor/DoorQr.jsx · DONOR-2. A PAGE'S LINK FOR THE DOOR: A QR CODE AND COPY LINK.
//
// Props:
//   path          the page's public path, e.g. "/volunteer-page/harborlight/saturday-crew"
//                 (or a full https URL, used as it is)
//   filenameBase  the PNG's name before "-qr.png", e.g. "volunteer-page-saturday-crew"
//   label         optional button word (default "QR code for the door")
//
// The link is the app's own origin plus the page's path (the same rule the
// page list's Share uses), so the code a volunteer scans at the door opens the
// very page the editor publishes. The PNG is made in the browser (the qrcode
// package) and saved with the app's one file saver; nothing is sent anywhere.
import { LIGHT } from "../../theme/tokens";
import { useState } from "react";
import { T } from "../../components/shared";
import { saveFile, sayOnScreen } from "../../lib/saveFile";

export function publicPageUrl(path) {
  const p = String(path || "");
  if (/^https?:\/\//i.test(p)) return p;
  if (typeof window === "undefined") return p;
  return window.location.origin + (p.startsWith("/") ? p : "/" + p);
}

const btn = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 8, padding: "7px 12px", fontSize: 12.5, fontWeight: 600, color: T.ink, cursor: "pointer" };

export default function DoorQr({ path, filenameBase = "page", label = "QR code for the door" }) {
  const url = publicPageUrl(path);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  async function download() {
    if (!url || busy) return;
    setBusy(true);
    try {
      const QRCode = (await import("qrcode")).default;   // FIX-68: fetched on the press
      const dataUrl = await QRCode.toDataURL(url, { width: 1024, margin: 2, color: { dark: LIGHT.ink, light: LIGHT.white } });
      const bytes = Uint8Array.from(atob(dataUrl.split(",")[1] || ""), c => c.charCodeAt(0));
      saveFile(new Blob([bytes], { type: "image/png" }), `${filenameBase}-qr.png`);
    } catch { sayOnScreen({ ok: false, sentence: "The QR code could not be made. Try again." }); }
    setBusy(false);
  }
  async function copy() {
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1800); }
    catch { sayOnScreen({ ok: false, sentence: "Your browser would not copy. The link is " + url }); }
  }
  return (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }} data-testid="door-qr">
      <button type="button" style={btn} onClick={download} disabled={!url || busy} title={url ? undefined : "The page needs a link first"} data-testid="door-qr-download">{busy ? "Making it…" : label}</button>
      <button type="button" style={btn} onClick={copy} disabled={!url} title={url ? undefined : "The page needs a link first"} data-testid="door-qr-copy">{copied ? "Copied" : "Copy link"}</button>
    </div>
  );
}
