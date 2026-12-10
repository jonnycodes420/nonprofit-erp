// server/site/sitePartners.js · LANDING-6 item 6. "IN THEIR WORDS" ON THE WEBSITE.
//
// The quote, its attribution and the partner logos the marketing site shows come from here,
// set by a super-admin on /ops → Site partners. None of it is in the repo: the repo is public
// and a customer's name, words or logo never go in it. With no quote and no logo the section
// hides on every page; it never shows a placeholder.
//
// A logo is kept twice: the file as uploaded (original), and the cream PNG the site draws. The
// cream copy is made once, on upload: the logo's shape (its alpha, or for a logo on a solid
// ground, how dark each pixel is) painted cream #F0EDE6, trimmed, at most 1600 x 320, so it is
// sharp at 4x where the site draws it 56 to 76 px tall. An SVG is drawn to pixels here and never
// served as SVG, so nothing an upload carries can run on our origin.
//
// The public read is cached in memory and dropped on every write; the browser may keep it a minute.
"use strict";
const { newId } = require("../shared/newId");

const CREAM = [240, 237, 230];   // #F0EDE6, the marketing site's cream
const MAX_BYTES = 3 * 1024 * 1024;
const TYPES = { "image/png": "png", "image/jpeg": "jpeg", "image/webp": "webp", "image/svg+xml": "svg", "image/gif": "gif" };
const LIMITS = { words: 600, gold: 300, who: 120, alt: 160, figure: 40 };
const MISSING = new Set(["42P01", "42703"]);

let cached = null;   // { at, body }
const CACHE_MS = 60 * 1000;
const drop = () => { cached = null; };

const clean = (s, n) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, n);

// The counting figure: one whole number with what is written around it ("$5,000", "40 hours" is
// "40"). Only a figure Jonathan marks counts, and only one that is in the quote, word for word.
const FIGURE = /^([^\d]{0,3})(\d{1,3}(?:,\d{3})+|\d+)([^\d]{0,3})$/;
function figureOf(text, words) {
  const m = text ? FIGURE.exec(text) : null;
  if (!m || !words.includes(text)) return null;
  return { text, pre: m[1], to: Number(m[2].replace(/,/g, "")), post: m[3] };
}

// The quote as the site draws it: the words, with `gold` set in gold italic when the words end with
// it, and the marked figure (if any) for the site to count up.
function quoteOf(row) {
  if (!row || !row.words) return null;
  const words = row.words, gold = row.gold && words.endsWith(row.gold) ? row.gold : "";
  return { lead: gold ? words.slice(0, words.length - gold.length).replace(/\s+$/, " ") : words, gold, who: row.who || "", figure: figureOf(row.figure, words) };
}

async function readAll(query) {
  const [q] = await query(`SELECT words, gold, who, figure, updated_at FROM site_partner_quote WHERE id = 'site'`).catch(e => { if (MISSING.has(e.code)) return []; throw e; });
  const logos = await query(`SELECT id, alt, width, height, position, original_type, original_name, created_at, created_by_name
      FROM site_partner_logos WHERE removed_at IS NULL ORDER BY position, created_at`).catch(e => { if (MISSING.has(e.code)) return []; throw e; });
  return { quote: q || null, logos };
}

// GET /public/site-partners: what the site draws, and nothing else (no file names, no who-uploaded).
async function publicView(query) {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.body;
  const { quote, logos } = await readAll(query);
  const body = {
    quote: quoteOf(quote),
    logos: logos.map(l => ({ id: l.id, alt: l.alt, width: l.width, height: l.height, src: `/public/site-partners/logos/${l.id}.png` })),
  };
  cached = { at: Date.now(), body };
  return body;
}

// GET /ops/site-partners: the same, with the raw fields the panel edits.
async function opsView(query) {
  const { quote, logos } = await readAll(query);
  return {
    quote: { words: (quote && quote.words) || "", gold: (quote && quote.gold) || "", who: (quote && quote.who) || "", figure: (quote && quote.figure) || "" },
    shown: quoteOf(quote),
    logos: logos.map(l => ({ id: l.id, alt: l.alt, width: l.width, height: l.height, originalName: l.original_name, src: `/public/site-partners/logos/${l.id}.png` })),
  };
}

async function saveQuote(query, body, who) {
  const words = clean(body.words, LIMITS.words), gold = clean(body.gold, LIMITS.gold), by = clean(body.who, LIMITS.who), figure = clean(body.figure, LIMITS.figure);
  if (gold && !words.endsWith(gold)) return { error: "gold_not_ending", field: "gold", message: "The gold words must be the last words of the quote, exactly as typed there." };
  if (figure && !figureOf(figure, words)) return { error: "figure_not_in_quote", field: "figure", message: "The number to count must be one whole number from the quote, typed exactly as it appears there, like $5,000." };
  if (words && !by) return { error: "who_required", field: "who", message: "Say who said it. A quote on the site always carries its attribution." };
  await query(`INSERT INTO site_partner_quote (id, words, gold, who, figure, updated_at, created_by, created_by_name) VALUES ('site', ?, ?, ?, ?, NOW(), ?, ?)
      ON CONFLICT (id) DO UPDATE SET words = EXCLUDED.words, gold = EXCLUDED.gold, who = EXCLUDED.who, figure = EXCLUDED.figure, updated_at = NOW(),
        created_by = EXCLUDED.created_by, created_by_name = EXCLUDED.created_by_name`, [words, gold, by, figure, who.id, who.name]);
  drop();
  return { ok: true };
}

// The cream copy: the logo's shape, painted cream. Pure pixels in, PNG out.
async function creamOf(buffer, type) {
  const sharp = require("sharp");
  const svg = type === "image/svg+xml";
  // An SVG is drawn large (it has no pixels of its own to stay under); a raster is never enlarged.
  const base = sharp(buffer, { failOn: "none", density: svg ? 600 : 72, limitInputPixels: 40e6 })
    .resize({ width: 1600, height: 320, fit: "inside", withoutEnlargement: !svg });
  const { data, info } = await base.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let opaque = true;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 250) { opaque = false; break; }
  const out = Buffer.alloc(info.width * info.height * 4);
  for (let i = 0; i < data.length; i += 4) {
    // On a solid ground the logo is what is darker than the ground (most logos are dark on white).
    const lum = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    const a = opaque ? Math.round(255 - lum) : data[i + 3];
    out[i] = CREAM[0]; out[i + 1] = CREAM[1]; out[i + 2] = CREAM[2]; out[i + 3] = a < 12 ? 0 : a;
  }
  const png = await sharp(out, { raw: { width: info.width, height: info.height, channels: 4 } }).trim({ threshold: 1 }).png({ compressionLevel: 9 }).toBuffer({ resolveWithObject: true });
  return { png: png.data, width: png.info.width, height: png.info.height };
}

async function addLogo(query, body, who) {
  const alt = clean(body.alt, LIMITS.alt);
  if (alt.length < 3) return { error: "alt_required", field: "alt", message: "Write the alt text: the partner's name as a screen reader should say it." };
  const m = typeof body.file === "string" ? body.file.match(/^data:([^;,]+);base64,(.*)$/s) : null;
  if (!m || !TYPES[m[1]]) return { error: "bad_file", field: "file", message: "Upload a PNG, JPEG, WebP, GIF or SVG logo." };
  const original = Buffer.from(m[2], "base64");
  if (!original.length) return { error: "bad_file", field: "file", message: "That file is empty." };
  if (original.length > MAX_BYTES) return { error: "too_large", field: "file", message: "That logo is over 3 MB. Upload a smaller file." };
  let c;
  try { c = await creamOf(original, m[1]); } catch { return { error: "bad_file", field: "file", message: "That file could not be read as an image." }; }
  if (!c.width || !c.height) return { error: "bad_file", field: "file", message: "That logo came out empty. Try a file with a transparent or white background." };
  const [{ n }] = await query(`SELECT COALESCE(MAX(position), -1) + 1 AS n FROM site_partner_logos WHERE removed_at IS NULL`);
  const id = newId("spl");
  await query(`INSERT INTO site_partner_logos (id, alt, position, original, original_type, original_name, cream, width, height, created_by, created_by_name)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [id, alt, Number(n) || 0, original, m[1], clean(body.name, 160) || null, c.png, c.width, c.height, who.id, who.name]);
  drop();
  return { ok: true, id };
}

// Removing a logo takes it off the site; the row and both files stay (removed_at), so it can be put back by hand.
async function removeLogo(query, id, who) {
  const rows = await query(`UPDATE site_partner_logos SET removed_at = NOW(), removed_by = ? WHERE id = ? AND removed_at IS NULL RETURNING id`, [who.id, String(id)]);
  drop();
  return rows.length ? { ok: true } : { error: "not_found", message: "That logo is already gone." };
}

async function logoPng(query, id) {
  const [r] = await query(`SELECT cream FROM site_partner_logos WHERE id = ? AND removed_at IS NULL`, [String(id)]).catch(e => { if (MISSING.has(e.code)) return []; throw e; });
  return r ? r.cream : null;
}

module.exports = { publicView, opsView, saveQuote, addLogo, removeLogo, logoPng, creamOf, quoteOf, LIMITS, _drop: drop };
