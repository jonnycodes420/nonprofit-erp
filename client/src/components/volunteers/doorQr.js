// volunteers/doorQr.js · DONOR-2 item 6 (F10). A QR CODE OF A PUBLIC LINK, AS A PNG TO PRINT FOR THE DOOR.
// The qrcode package loads only when someone asks for one, so the Volunteers screen carries none of it.
// Ink on white, with a quiet margin wide enough for a phone camera to find it on paper. The file is
// saved through saveFile, which says on screen what happened (downloaded, or why not).
import { saveFile } from "../../lib/saveFile";

export async function qrPngBlob(url) {
  const QR = (await import("qrcode")).default;
  const canvas = document.createElement("canvas");
  await QR.toCanvas(canvas, url, { width: 1024, margin: 4, errorCorrectionLevel: "M", color: { dark: "#0F1A12", light: "#FFFFFF" } });
  return new Promise((ok, no) => canvas.toBlob(b => (b ? ok(b) : no(new Error("no image"))), "image/png"));
}

export async function downloadQr(url, fileName) {
  if (!url) throw new Error("no link");
  return saveFile(await qrPngBlob(url), fileName || "qr.png", { type: "image/png" });
}
