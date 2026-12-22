// lib/focusRing.js · ONE BRASS FOCUS RING, FOR THE KEYBOARD ONLY.
//
// The ring itself is one rule in each page's <head> (index.html, giving.html, give.html), so nothing falls back to the
// browser's blue one; it has no weight, so a control with its own focus style keeps it. What a stylesheet can't know is
// how somebody got there: Safari doesn't focus a button that is clicked, so a menu or dialog that then puts focus on its
// first button looks like the keyboard did it, and the ring shows on a mouse click. This marks the page while the mouse
// or a finger is what was last used; the same <head> rule hides the ring on anything but a typing box until a key is pressed.
export function installFocusRing() {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  document.addEventListener("pointerdown", () => root.setAttribute("data-pointer", ""), { capture: true, passive: true });
  document.addEventListener("keydown", () => root.removeAttribute("data-pointer"), true);
}
