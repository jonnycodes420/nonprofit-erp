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

// The held address, for as long as the order is the one it was made for. Change the amount or the name and it is a new order:
// the form's own button is back, and the link to the old amount is gone. Clear `href` when a new checkout is asked for.
export function useHeldLink(href, ...order) {
  const now = JSON.stringify(order), kept = useRef({ href: "", order: "" });
  if (href !== kept.current.href) kept.current = { href, order: now };
  return href && kept.current.order === now ? href : "";
}

// A form's way out. `start()` as it asks for the checkout, `await leave(url)` with the address. Held by the browser, the form
// is no longer busy, and `link` is the address for as long as the order is the one it was made for.
export function usePayment(setBusy, ...order) {
  const [href, setHref] = useState("");
  const link = useHeldLink(href, ...order);
  return { href, link,
    start: () => { setBusy(true); setHref(""); },
    leave: async url => { const held = await leaveForPayment(url); if (held) { setHref(held); setBusy(false); } } };
}
