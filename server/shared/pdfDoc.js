// server/shared/pdfDoc.js · FIX-312. THE ONE PLACE A PDF IS MADE, AND IT PRINTS A NAME THE WAY ITS OWNER SPELLS IT.
// The type built into every PDF reader (Helvetica, Times) holds Western European letters only. For any other letter pdfkit
// writes a longer number than the reader expects, so that letter and all after it on the line come out as other letters.
//   · Text the document's own type holds is drawn exactly as pdfkit draws it, to the byte.
//   · A word it doesn't hold is drawn in Liberation (the widths of Helvetica and Times, so lines break where they did), and
//     Chinese, Japanese and Korean in WenQuanYi Micro Hei. Only that word changes type; the line keeps its place and height.
//   · Arabic, Hebrew, Thai, Hindi and their neighbors need letters joined or read from the right. Nothing here does that, so
//     canPrint(text) is false, and a caller leaves the person out or says so. Any other text that reaches a page with such a
//     word prints NOT_PRINTED in its place: never a question mark, never somebody else's letters.
// arch-check refuses require("pdfkit") anywhere else in server/ and routes/.
"use strict";
const PDFKit = require("pdfkit"), fontkit = require("fontkit"), fs = require("fs"), path = require("path");

const DIR = path.join(__dirname, "..", "assets", "fonts");
const CJK = "WenQuanYiMicroHei";
const NOT_PRINTED = "[can't be printed]";
const REPEATED = /\[can't be printed\](?:[^\S\n]+\[can't be printed\])+/g;   // two such words in a row say it once
const SCRIPTS = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Armenian}\p{Script=Georgian}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}\p{Script=Common}\p{Script=Inherited}]/u;
const LETTER = /[\p{L}\p{M}\p{N}]/u;
// Written for a screen (color, joining, direction): nothing to print, and letters on either side are not hurt by its going.
const SCREEN_ONLY = /[\u{1F3FB}-\u{1F3FF}\u{1F1E6}-\u{1F1FF}\u{E0020}-\u{E007F}\ufe00-\ufe0f\u20e3\u200c-\u200f\u202a-\u202e\u2066-\u2069]/u;
// A plain one says the same. Used only for what the type on the page doesn't hold.
const PLAIN = { "\u2010": "-", "\u2011": "-", "\u2012": "-", "\u2212": "-", "\u00ad": "", "\u200b": "", "\u2060": "", "\ufeff": "",
  "\u2002": " ", "\u2003": " ", "\u2004": " ", "\u2005": " ", "\u2006": " ", "\u2007": " ", "\u2008": " ", "\u2009": " ", "\u200a": " ", "\u202f": " ", "\u205f": " ", "\u2028": "\n", "\u2029": "\n" };
const ORDINARY = /^[\x20-\x7e\n]*$/;

// A type file is read when a name first needs it, once for the server's life.
const files = new Map();
const face = name => {
  if (!files.has(name)) {
    const buf = fs.readFileSync(path.join(DIR, name === CJK ? "wqy-microhei.ttc" : `${name}.ttf`));
    files.set(name, { buf, font: fontkit.create(buf, name === CJK ? CJK : undefined), seen: new Map() });
  }
  return files.get(name);
};
const inFile = (name, ch) => {
  const f = face(name), cp = ch.codePointAt(0);
  if (!f.seen.has(cp)) f.seen.set(cp, f.font.hasGlyphForCodePoint(cp));
  return f.seen.get(cp);
};
// Liberation's four weights hold the same letters, so one of them answers for all.
const drawable = ch => SCRIPTS.test(ch) && (inFile("LiberationSans-Regular", ch) || inFile(CJK, ch));
const like = name => {
  const serif = /times|serif|besley|georgia/i.test(name), bold = /bold|black|-?(?:600|700|800)/i.test(name), slant = /italic|oblique/i.test(name);
  return `Liberation${serif ? "Serif" : "Sans"}-${bold && slant ? "BoldItalic" : bold ? "Bold" : slant ? "Italic" : "Regular"}`;
};

/** Can every letter of this name (or address, or line) be printed as written? Empty is fine. An emoji is left out, not a no. */
function canPrint(text) {
  const t = String(text ?? "").normalize("NFC").trim();
  if (!t || ORDINARY.test(t)) return true;
  let seen = false;
  for (const ch of t) {
    if (/\s/.test(ch) || SCREEN_ONLY.test(ch) || ch in PLAIN) continue;
    const ok = drawable(ch);
    if (!ok && LETTER.test(ch)) return false;
    if (ok && !/\p{Extended_Pictographic}/u.test(ch)) seen = true;
  }
  return seen;
}

// What pdfkit's own drawing is made of. An update that renames one must be seen in the tests, not on a donor's receipt.
for (const m of ["_text", "_fragment", "_initOptions", "widthOfString", "boundsOfString", "currentLineHeight"]) {
  if (typeof PDFKit.prototype[m] !== "function") throw new Error(`pdfkit changed: ${m} is gone. server/shared/pdfDoc.js draws names through it.`);
}

class PdfDoc extends PDFKit {
  font(src, family, size) {
    if (typeof src === "string") this._faceName = src;
    return super.font(src, family, size);
  }
  // Does the type now set hold this character? pdfkit's own (standard) types answer by glyph name, a type file by its letters.
  _holds(ch) {
    if (ch === "\n") return true;
    const own = this._font && this._font.font;
    if (!own) return true;
    const cp = ch.codePointAt(0);
    this._held = this._held || new Map();
    if (!this._held.has(own)) this._held.set(own, new Map());
    const known = this._held.get(own);
    if (!known.has(cp)) known.set(cp, own.hasGlyphForCodePoint ? own.hasGlyphForCodePoint(cp) : cp >= 0x20 && cp <= 0xffff && own.characterToGlyph(cp) !== ".notdef");
    return known.get(cp);
  }
  // The text as it can be printed. Text the type holds comes back untouched. Doing it twice changes nothing.
  _clean(text) {
    if (text == null) return text;
    const raw = String(text);
    if (ORDINARY.test(raw)) return text;
    const t = raw.normalize("NFC").replace(/\r\n?/g, "\n").replace(/\t/g, "    ");
    if ([...t].every(ch => this._holds(ch))) return t === raw ? text : t;
    let gone = false;
    const words = t.split(/(\s+)/).map(w => {
      let out = "";
      for (const ch of w) {
        if (this._holds(ch)) out += ch;
        else if (ch in PLAIN) out += PLAIN[ch];
        else if (!SCREEN_ONLY.test(ch) && drawable(ch)) out += ch;
        else if (LETTER.test(ch) && !SCREEN_ONLY.test(ch)) return w.match(/^[("'“‘[]*/)[0] + NOT_PRINTED + w.match(/[)"'”’\],.;:!?]*$/)[0];
        else gone = true;
      }
      return out;
    });
    let out = words.join("");
    out = out.replace(REPEATED, NOT_PRINTED);
    return gone ? out.replace(/(\S) {2,}(?=\S)/g, "$1 ").replace(/^ +(?=\S)/, "") : out;   // an emoji leaves no gap behind
  }
  // A line in pieces, each with the type that holds it: null is the document's own.
  _pieces(line) {
    const out = [], add = (type, s) => { const last = out[out.length - 1]; if (last && last.type === type) last.text += s; else out.push({ type, text: s }); };
    const lib = like(this._faceName || (this._font && this._font.name) || "Helvetica");
    for (const w of line.split(/(\s+)/)) {
      if (!w) continue;
      const chars = [...w];
      if (chars.every(ch => this._holds(ch))) add(null, w);
      else if (chars.every(ch => inFile(lib, ch))) add(lib, w);
      else for (const g of w.match(/\P{M}\p{M}*|\p{M}+/gu)) {
        const cs = [...g];
        add(cs.every(ch => this._holds(ch)) ? null : cs.every(ch => inFile(lib, ch)) ? lib : CJK, g);
      }
    }
    return out;
  }
  _odd(line) { return !ORDINARY.test(line) && [...line].some(ch => !this._holds(ch)); }
  // Draw or measure in another type, then put everything back, line height included.
  _in(type, go) {
    if (!type) return go();
    const was = { _font: this._font, _fontSource: this._fontSource, _fontFamily: this._fontFamily };
    if (!this._registeredFonts[type]) this.registerFont(type, face(type).buf, type === CJK ? CJK : undefined);
    super.font(type);
    this._lineFont = was._font;
    try { return go(); } finally { Object.assign(this, was); this._lineFont = null; }
  }
  currentLineHeight(includeGap) {
    return this._lineFont ? this._lineFont.lineHeight(this._fontSize, includeGap) : super.currentLineHeight(includeGap);
  }
  _text(text, ...rest) { return super._text(this._clean(text), ...rest); }
  boundsOfString(text, ...rest) { return super.boundsOfString(this._clean(text), ...rest); }
  widthOfString(text, options = {}) {
    if (this._lineFont || text == null) return super.widthOfString(text, options);
    const s = this._clean(text);
    if (!this._odd(String(s))) return super.widthOfString(s, options);
    const between = (options.characterSpacing || 0) * (options.horizontalScaling || 100) / 100;
    return this._pieces(String(s)).reduce((w, p, i) => w + (i ? between : 0) + this._in(p.type, () => super.widthOfString(p.text, options)), 0);
  }
  // One line. pdfkit draws it itself unless a letter in it needs another type.
  _fragment(text, x, y, options) {
    const line = String(this._clean(String(text))).replace(/\n/g, "");
    if (this._lineFont || !this._odd(line)) return super._fragment(line, x, y, options);
    const own = this._font, spacing = options.characterSpacing || 0;
    let gap = options.wordSpacing || 0, words = null;
    if (options.width && options.align === "right") x += options.lineWidth - this.widthOfString(line.replace(/\s+$/, ""), options);
    else if (options.width && options.align === "center") x += options.lineWidth / 2 - options.textWidth / 2;
    else if (options.width && options.align === "justify") {
      gap = Math.max(0, (options.lineWidth - this.widthOfString(line.replace(/\s+/g, ""), options)) / Math.max(1, line.trim().split(/\s+/).length - 1) - this.widthOfString(" ") - spacing);
    }
    if (gap) words = line.trim().split(/\s+/);
    // Every piece sits on the line of the document's own type.
    const { ascender: a, descender: d, xHeight: xh } = own;
    const at = { "svg-middle": xh / 2, middle: (a + d) / 2, "svg-central": (a + d) / 2, bottom: d, ideographic: d, alphabetic: 0, mathematical: a / 2, hanging: 0.8 * a };
    const baseline = typeof options.baseline === "number" ? options.baseline : -(at[options.baseline] ?? a) / 1000 * this._fontSize;
    const { width: _w, align: _a, wordSpacing: _g, destination, ...rest } = options;
    let first = true;
    const draw = (pieces, after) => pieces.forEach((p, i) => {
      const extra = i === pieces.length - 1 ? after : 0;
      const step = this._in(p.type, () => super.widthOfString(p.text, options)) + spacing;
      this._in(p.type, () => super._fragment(p.text, x, y, { ...rest, baseline, wordCount: 1, textWidth: step + extra - spacing * (p.text.length - 1), ...(first && destination != null ? { destination } : {}) }));
      first = false; x += step + extra;
    });
    if (!words) draw(this._pieces(line), 0);
    else words.forEach((w, i) => draw(this._pieces(i < words.length - 1 ? `${w} ` : w), i < words.length - 1 ? gap : 0));
  }
}

module.exports = PdfDoc;
module.exports.canPrint = canPrint;
module.exports.NOT_PRINTED = NOT_PRINTED;
