// lib/firstMoment.js · FIX-74 item 5. THE TOAST FOR A CONNECTION, AND CONFETTI THE FIRST TIME ONLY.
//
// Built to the approved mockup (_briefs/FIX-74-mockups/first-connection-confetti.html): an ink toast at the
// bottom right that leads with what is now possible, and about 1.1 s of 70 emerald, brass and cream pieces
// rising from it, drawn on a canvas that covers the page and nothing outside it. Whether it is the first
// time is the server's answer (`moment.first`, from connection_firsts), never a flag kept in this browser.
// A reconnect gets the toast alone; so does anyone with reduced motion on.
//
// Plain DOM, not React: the toast outlives the screen that called it (the OAuth landing moves on to
// Connections while it shows), and the app's first download never carries it (callers import() it).
// Staff screens only: no donor-facing page imports this file.

const INK = "#0F1A12", WHITE = "#FFFFFF", CREAM = "#F0EDE6", EMERALD = "#0D5C3A", BRASS = "#C9A84C";
const PIECES = 70, RUN_MS = 1100, FADE_FROM_MS = 700, SHOW_MS = 4000;
const COLOURS = [EMERALD, EMERALD, BRASS, BRASS, CREAM];

let current = null;

const reduced = () => {
  try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; }
};

function toastEl(moment) {
  const el = document.createElement("div");
  el.setAttribute("role", "status");
  el.setAttribute("data-testid", "first-moment");
  el.setAttribute("data-first", moment.first ? "1" : "0");
  el.setAttribute("data-tool", moment.tool || "");
  const phone = window.innerWidth < 520;
  Object.assign(el.style, {
    position: "fixed", bottom: phone ? "calc(88px + env(safe-area-inset-bottom, 0px))" : "24px",   // above the phone tab bar
    right: phone ? "16px" : "24px", left: phone ? "16px" : "auto",
    width: phone ? "auto" : "330px", zIndex: "10000", background: INK, color: WHITE, borderRadius: "12px",
    padding: "14px 16px", boxSizing: "border-box", fontFamily: "inherit",
    opacity: "0", transform: "translateY(12px)", transition: "opacity .25s, transform .25s",
  });
  const t = document.createElement("p");
  Object.assign(t.style, { margin: "0", fontWeight: "600", fontSize: "14px", lineHeight: "1.4" });
  t.textContent = moment.title;
  const b = document.createElement("p");
  Object.assign(b.style, { margin: "2px 0 0", fontSize: "13px", lineHeight: "1.45", color: BRASS });
  b.textContent = moment.line;
  el.append(t, b);
  return el;
}

function burst(from) {
  const cv = document.createElement("canvas");
  cv.setAttribute("aria-hidden", "true");
  cv.setAttribute("data-testid", "first-moment-confetti");
  Object.assign(cv.style, { position: "fixed", inset: "0", width: "100%", height: "100%", pointerEvents: "none", zIndex: "10001" });
  document.body.appendChild(cv);
  const dpr = window.devicePixelRatio || 1, w = window.innerWidth, h = window.innerHeight;
  cv.width = w * dpr; cv.height = h * dpr;
  const ctx = cv.getContext("2d");
  if (!ctx) { cv.remove(); return; }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const r = from.getBoundingClientRect();
  const span = Math.max(40, r.width - 80);
  const parts = [];
  for (let i = 0; i < PIECES; i++) {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.6, v = 4 + Math.random() * 6;
    parts.push({ x: r.left + 40 + Math.random() * span, y: r.top + 10, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
      w: 5 + Math.random() * 5, h: 3 + Math.random() * 4, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4, c: COLOURS[i % 5] });
  }
  const t0 = performance.now();
  const step = now => {
    const e = now - t0;
    ctx.clearRect(0, 0, w, h);
    const alpha = Math.max(0, 1 - Math.max(0, e - FADE_FROM_MS) / (RUN_MS - FADE_FROM_MS));
    for (const p of parts) {
      p.vy += 0.22; p.vx *= 0.98; p.x += p.vx; p.y += p.vy; p.rot += p.vr;
      ctx.save(); ctx.globalAlpha = alpha; ctx.translate(p.x, p.y); ctx.rotate(p.rot);
      ctx.fillStyle = p.c; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); ctx.restore();
    }
    if (e < RUN_MS) requestAnimationFrame(step); else cv.remove();
  };
  requestAnimationFrame(step);
}

// Show one moment ({ tool, first, title, line }, as the server words it). Confetti only when first.
export function showMoment(moment) {
  if (!moment || !moment.title || typeof document === "undefined") return;
  if (current) current.remove();
  const el = toastEl(moment);
  current = el;
  document.body.appendChild(el);
  requestAnimationFrame(() => { el.style.opacity = "1"; el.style.transform = "translateY(0)"; });
  if (moment.first && !reduced()) requestAnimationFrame(() => burst(el));
  setTimeout(() => {
    el.style.opacity = "0"; el.style.transform = "translateY(12px)";
    setTimeout(() => { el.remove(); if (current === el) current = null; }, 300);
  }, SHOW_MS);
}

// Several (a claim can return more than one): the first moments first, one after another.
export function showMoments(list) {
  const ms = (Array.isArray(list) ? list : []).filter(Boolean).sort((a, b) => Number(!!b.first) - Number(!!a.first));
  ms.forEach((m, i) => setTimeout(() => showMoment(m), i * (SHOW_MS + 400)));
}
