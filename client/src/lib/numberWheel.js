// lib/numberWheel.js · FIX-63 item 2. SCROLLING NEVER CHANGES A NUMBER SOMEBODY TYPED.
//
// Fleet (17 Dec): "Editing a grant ask of $124 saved $120 ... with the field verified reading 124 before save." In Chrome
// and Safari a focused <input type="number"> takes the scroll wheel as its up and down arrows: type 124, scroll to the
// Save button with the pointer over the box, and four notches later it holds 120. Nearly a hundred boxes in Steward are
// number boxes. Installed once at boot (main.jsx, the public pages included): when the wheel turns over a number box
// somebody is in, the box lets go of the keyboard first, so the page scrolls and the number stays as typed. The arrow
// keys still step it.
export function installNumberWheel() {
  if (typeof document === "undefined") return;
  document.addEventListener("wheel", () => {
    const el = document.activeElement;
    if (el && el.tagName === "INPUT" && el.type === "number") el.blur();
  }, { capture: true, passive: true });
}
