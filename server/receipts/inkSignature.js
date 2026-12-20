// server/receipts/inkSignature.js · FIX-72 item 6. A SIGNATURE PRINTS IN INK.
//
// LETTERS-1 kept the pen's own colour, so a letter in ink and white carried one blue mark. Every mark in the picture is
// now drawn in ink (#0F1A12, the letter's own text colour) at the moment it prints, so a signature saved before this
// prints right without anybody uploading it again. Only the picture's shape is kept: how solid each dot is. A picture
// with its paper still on it (a JPEG, a flat PNG) is read against that paper, so the paper is not turned into a block.
//   inkSignature(uri) → a PNG data URI, or the uri it was given when the picture can't be read
"use strict";

const INK = [0x0f, 0x1a, 0x12];
const RE = /^data:image\/(png|jpe?g);base64,([A-Za-z0-9+/=]+)$/;

async function inkSignature(uri) {
  const m = RE.exec(String(uri || ""));
  if (!m) return uri || null;
  try {
    const sharp = require("sharp");
    const { data, info } = await sharp(Buffer.from(m[2], "base64")).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const { width: w, height: h } = info;
    let clear = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] < 20) clear++;
    if (clear < w * h * 0.02) {
      // The paper is still there: its colour is the brightest corner, and a dot is as solid as it is far from it.
      const at = (x, y) => { const i = (y * w + x) * 4; return [data[i], data[i + 1], data[i + 2]]; };
      const sum = c => c[0] + c[1] + c[2];
      const paper = [at(0, 0), at(w - 1, 0), at(0, h - 1), at(w - 1, h - 1)].sort((a, b) => sum(b) - sum(a))[0];
      for (let i = 0; i < data.length; i += 4) {
        const far = Math.abs(data[i] - paper[0]) + Math.abs(data[i + 1] - paper[1]) + Math.abs(data[i + 2] - paper[2]);
        data[i + 3] = far < 60 ? 0 : far < 120 ? Math.round(data[i + 3] * (far - 60) / 60) : data[i + 3];
      }
    }
    for (let i = 0; i < data.length; i += 4) { data[i] = INK[0]; data[i + 1] = INK[1]; data[i + 2] = INK[2]; }
    const png = await sharp(data, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();
    return "data:image/png;base64," + png.toString("base64");
  } catch { return uri; }
}

module.exports = { inkSignature };
