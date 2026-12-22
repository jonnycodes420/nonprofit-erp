// publicPages/OpenThumb.jsx · DONOR-4 item 4. A CARD'S PICTURE IS THE WAY IN.
//
// The picture on a card in Communications, Fundraising, Volunteers and Events
// is the page or the email itself, and a click on it opens that page in its
// editor (an email in the email editor), the same as the card's Edit. On
// hover or keyboard focus it says where it goes: "Open the page →" or
// "Open the email →". With nothing to open (a read-only seat), it is only a
// picture.
import { T } from "../shared";

const CSS = `.open-thumb{position:relative;display:block;width:100%;padding:0;border:0;margin:0;background:none;cursor:pointer;font:inherit;text-align:left}
.open-thumb .open-thumb-say{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);opacity:0;transition:opacity .15s;pointer-events:none;white-space:nowrap}
.open-thumb:hover .open-thumb-say,.open-thumb:focus-visible .open-thumb-say{opacity:1}
.open-thumb:focus-visible{outline:2px solid ${T.greenLine};outline-offset:2px}`;

export default function OpenThumb({ medium = "page", onOpen, children, testid = "open-thumb" }) {
  if (!onOpen) return children;
  const say = medium === "email" ? "Open the email →" : medium === "letter" ? "Open the letter →" : "Open the page →";
  return (
    <button type="button" className="open-thumb" data-testid={testid} aria-label={say.replace(" →", "")} onClick={onOpen}>
      <style>{CSS}</style>
      {children}
      <span className="open-thumb-say" style={{ background: T.white, color: T.ink, borderRadius: 999, padding: "9px 16px", fontSize: 14, fontWeight: 700, boxShadow: "0 6px 20px rgba(0,0,0,.18)" }}>{say}</span>
    </button>
  );
}
