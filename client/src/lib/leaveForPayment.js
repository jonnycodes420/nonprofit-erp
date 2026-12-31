// client/src/lib/leaveForPayment.js · FIX-322 (MEMBERS-3's rule, one copy). LEAVING FOR STRIPE'S PAGE, FRAMED OR NOT.
//
// Stripe refuses to draw inside a frame. A public page pasted into an organization's own website used to send its frame there,
// and the donor was left with an empty white box. Every page a website can frame leaves through here.
//
// A frame may move the top window on the donor's own click (`allow-top-navigation-by-user-activation`). If the browser refuses,
// the form shows a link to tap, for the SAME checkout: a second press must never open a second one.
import { useRef, useState } from "react";

export const framed = () => { try { return window.top !== window.self; } catch { return true; } };

// null: the page is leaving. An address: the browser held the frame, so show it as a link with target="_top".
export async function leaveForPayment(url) {
  if (!framed()) { window.location.href = url; return null; }
  try { window.top.location.href = url; } catch { /* refused: the caller shows the link */ }
  // Navigating the top unloads this frame. If we are still here, the browser held it.
  await new Promise(res => setTimeout(res, 1500));
  return url;
}

// A checkout is for the order as it stood when she pressed, never as it stands when the address comes back: that takes seconds,
// and she can pick another amount meanwhile. `press()` on the press; `same` while the form still shows that very order, which
// is the only time the link to its checkout may show. Otherwise the form's own button is back.
export function useOrder(...order) {
  const now = JSON.stringify(order), pressed = useRef("");
  return { press: () => { pressed.current = now; }, same: pressed.current === now };
}

// A form's way out. `start()` as it asks for the checkout, `await leave(url)` with the address. Held by the browser, the form
// is no longer busy, and `link` is the address for as long as the order is the one she pressed for.
export function usePayment(setBusy, ...order) {
  const [href, setHref] = useState("");
  const { press, same } = useOrder(...order);
  return { link: same ? href : "",
    start: () => { press(); setBusy(true); setHref(""); },
    leave: async url => { const held = await leaveForPayment(url); if (held) { setHref(held); setBusy(false); } } };
}
