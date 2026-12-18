// volunteers/doorQr.js · DONOR-2 item 6 (F10). A QR CODE OF A PUBLIC LINK, AS A PNG TO PRINT FOR THE DOOR.
// The qrcode package loads only when someone asks for one, so the Volunteers screen carries none of it.
// Ink on white, with a quiet margin wide enough for a phone camera to find it on paper.

export async function qrPngDataUrl(url) {
  const QR = (await import("qrcode")).default;
  return QR.toDataURL(url, { width: 1024, margin: 4, errorCorrectionLevel: "M", color: { dark: "#0F1A12", light: "#FFFFFF" } });
}

export async function downloadQr(url, fileName) {
  if (!url) throw new Error("no link");
  const dataUrl = await qrPngDataUrl(url);
  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = String(fileName || "qr.png").replace(/[\\/:*?"<>|]+/g, " ").trim();
  document.body.appendChild(a);
  a.click();
  a.remove();
}
