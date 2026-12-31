// server/events/lookEventPage.js · DONOR-2. THE EVENT PAGE IN THE ORG'S LOOK.
//
// eventPageHtml (server/events/helpers.js) hands over here when the event wears
// one of the four looks (events.look, or the editor's draft of it); an event
// with no look draws exactly as it always has. The mockup is
// _briefs/DONOR-1-mockups/library/event.png: the photograph on one side, and on
// the other the org's mark, the title with its italic half, When and Where, the
// org's words about it, and every ticket type with its own number box, a total
// and one button.
//
// The rules it keeps:
//   · it is a plain form POST to /e/:slug/checkout (or /register for a free
//     ticket), so it takes a card with no script; the + and − buttons and the
//     live total are the only script, and the page reads whole without them;
//   · the server prices every ticket from its level (donateHandler); nothing on
//     this form is a price;
//   · the deductible part is server/events/ticketTruth.js ticketFacts, the same
//     number the editor's check holds against the price, and it prints only
//     when the org's legal name, EIN and receipt address are on file;
//   · the sections come in the page's own order with its hidden ones left out
//     (shared/pageLayers.js layerTree "event"), the footer always last.
"use strict";
const LH = require("../public/lookHtml");
const TT = require("./ticketTruth");
const PIC = require("../shared/pictures");

let PL = null;
async function layersMod() { return PL || (PL = await import("../../shared/pageLayers.js")); }

const CSS = `
.ev{display:grid;grid-template-columns:minmax(0,1fr)}
.ev-photo{min-height:300px}
.ev-side{padding:0 20px 20px;min-width:0}
.ev-sec{margin:0 0 30px}
.ev-title{margin:8px 0 24px}
.ev-title h1{font-size:2.6rem;line-height:1.08}
.ev-when{display:flex;flex-wrap:wrap;gap:16px 44px}
.ev-when div{min-width:0}
.ev-when b{font-weight:500;color:var(--lk-text)}
.ev-when a{color:var(--lk-acc);font-size:.875rem}
.ev-about{font-family:var(--lk-serif);font-size:1.2rem;line-height:1.7;color:var(--lk-body);white-space:pre-line}
.ev-row{display:grid;grid-template-columns:minmax(0,1fr);gap:12px 18px;align-items:center;padding:18px 0;border-bottom:1px solid var(--lk-line)}
.ev-row h3{font-size:1.3rem;line-height:1.25}
.ev-row .lk-small{margin-top:4px}
.ev-buy{display:flex;flex-wrap:wrap;align-items:center;gap:10px 14px;justify-content:space-between;min-width:0}
.ev-buy .lk-small{max-width:260px}
.ev-price{font-family:var(--lk-serif);font-size:1.35rem;color:var(--lk-text);white-space:nowrap}
.ev-step{display:flex;align-items:stretch;border:1px solid var(--lk-line);border-radius:10px;overflow:hidden}
.ev-step button{background:transparent;border:none;color:var(--lk-text);width:40px;font-size:1.1rem;cursor:pointer;font-family:inherit}
.lk .ev-step input{width:52px;min-height:42px;border:none;border-left:1px solid var(--lk-line);border-right:1px solid var(--lk-line);border-radius:0;text-align:center;padding:6px 2px;background:transparent;-moz-appearance:textfield}
.ev-step input::-webkit-outer-spin-button,.ev-step input::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}
.ev-who{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;margin:22px 0 0}
.ev-total{display:flex;flex-wrap:wrap;gap:14px 24px;align-items:center;justify-content:space-between;padding:22px 0 0}
.ev-total output{display:block;font-family:var(--lk-serif);font-size:1.9rem;color:var(--lk-text)}
.ev-pill-shut{display:inline-block;border:1px solid var(--lk-line);border-radius:99px;padding:4px 12px;font-size:.8rem;color:var(--lk-muted)}
.ev-wait summary{list-style:none;cursor:pointer;color:var(--lk-acc);font-size:.875rem;font-weight:600}
.ev-wait summary::-webkit-details-marker{display:none}
.ev-wait form{display:grid;gap:10px;margin-top:10px}
.ev-gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:8px}
.ev-gallery img{display:block;width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:10px}
@media (min-width:900px){
  .ev{grid-template-columns:minmax(0,1fr) minmax(0,1fr);min-height:100vh}
  .ev-photo{position:sticky;top:0;height:100vh;min-height:0}
  .ev-side{padding:0 56px 30px 64px}
  .ev-title h1{font-size:3.6rem}
  .ev-who{grid-template-columns:1fr 1fr}
  .ev-row{grid-template-columns:minmax(0,1fr) auto}
  .ev-buy{justify-content:flex-end;text-align:right}
}
`;

// The +/− buttons and the live total. One kind of ticket per checkout (the
// server prices one level at a time): choosing a second kind clears the first
// and says so. The deductible total sums the same numbers the rows print.
const SCRIPT = `(function(){var f=document.getElementById('ev-tickets');if(!f)return;
var rows=[].slice.call(f.querySelectorAll('[data-ticket]')),out=document.getElementById('ev-total'),ded=document.getElementById('ev-ded'),one=document.getElementById('ev-one');if(!out)return;
function money(c){var d=c/100;return '$'+d.toLocaleString('en-US',{minimumFractionDigits:c%100?2:0,maximumFractionDigits:2})}
function sum(){var t=0,d=0;rows.forEach(function(r){var i=r.querySelector('input');var n=Math.max(0,parseInt(i.value,10)||0);t+=n*(+r.getAttribute('data-price'));d+=n*(+r.getAttribute('data-ded')||0)});
out.textContent=money(t);if(ded){ded.textContent=d>0?money(d)+' of this is tax-deductible.':'';}}
function only(row){var cleared=false;rows.forEach(function(r){if(r!==row){var i=r.querySelector('input');if((parseInt(i.value,10)||0)>0){i.value=0;cleared=true}}});if(one)one.hidden=!cleared}
rows.forEach(function(r){var i=r.querySelector('input');r.querySelectorAll('button[data-step]').forEach(function(b){b.addEventListener('click',function(){var max=+i.max||50;var v=Math.min(max,Math.max(0,(parseInt(i.value,10)||0)+(+b.getAttribute('data-step'))));i.value=v;if(v>0)only(r);sum()})});
i.addEventListener('input',function(){if((parseInt(i.value,10)||0)>0)only(r);sum()})});sum()})();`;

// deps: { query, orgToday, orgTz, publicAppUrl, EPG, evDayWords, evMoney, evSeatsLeft, NOT_ON_SALE }
async function lookEventHtml(e, q, { editable = false, look, layers, example = "" }, deps) {
  const { query, EPG, evDayWords, evMoney, evSeatsLeft, NOT_ON_SALE } = deps;
  const esc = LH.esc;
  const org = await LH.lookOrg(query, e.org_id);
  const kit = await LH.lookKit(org, look, { inert: editable });
  const pay = await require("../shared/publicFacts").orgPayState(e.org_id);   // Core's read of the org (products.json core.org)
  const canTakeACard = !!(pay && pay.stripe_connected && pay.stripe_account_id);
  const levels = await query(
    `SELECT id, kind, name, price, member_price, fmv, capacity, recognition, benefits
       FROM event_levels WHERE org_id=? AND event_id=? AND retired_at IS NULL ORDER BY kind DESC, position, price`, [e.org_id, e.id]);
  const facts = new Map((await TT.ticketFacts(levels)).map(f => [f.id, f]));
  // The claim the page makes: every one in the editor (the list beside it judges them), only true ones in public.
  const claims = f => f.priceCents > 0 && f.statedDeductibleCents > 0 && (editable || kit.taxReady);
  const L = await layersMod();
  const tree = L.layerTree("event", { layers });
  const shown = id => { const s = tree.find(x => x.id === id); return !!s && !s.hidden; };
  const hiddenPart = id => tree.some(s => s.parts.some(p => p.id === id && p.hidden));

  const slugPath = e.public_slug ? `/e/${esc(e.public_slug)}` : "#";
  const day = EPG.civil(e.date), lastDay = EPG.civil(e.end_date);
  const dateWords = lastDay && lastDay !== day ? `${evDayWords(day)} to ${evDayWords(lastDay)}` : evDayWords(day);
  const times = EPG.timeRangeWords(e.start_time, e.end_time);
  const today = deps.orgToday(await deps.orgTz(e.org_id));   // ORG_TZ_SEAM_OK
  const door = await require("./pageOpen").stateOf(e, today), isOver = door.over;   // FIX-192: archived or over, it sells nothing
  // FIX-69 item 4: the address, or "Address coming"; never a bare name with a map of nowhere.
  const ES = await import("../../shared/eventShape.js");
  const venue = ES.venueOf(e.location);
  const money = c => evMoney(c / 100);

  // ── THE SECTIONS ─────────────────────────────────────────────────────
  // The kind of event as words ("open_house" -> "Open house"); "other" says nothing.
  const kind = String(e.event_type || "").trim().toLowerCase();
  const eyebrow = kind && kind !== "other" ? kind.replace(/_/g, " ").replace(/^./, c => c.toUpperCase()) : "";
  const sec = {};
  sec.hero = `<div class="ev-sec ev-title" data-layer="hero">${eyebrow ? `<div class="lk-eyebrow">${esc(eyebrow)}</div>` : ""}
    ${LH.headlineHtml(kit, e.name, { attrs: editable ? ` data-st-edit="name"` : "" })}</div>`;
  sec.when = `<div class="ev-sec ev-when" data-layer="when" data-testid="event-when">
    <div><span class="lk-label">When</span><b>${esc(dateWords)}${times ? `, ${esc(times)}` : ""}</b>${door.closed ? "" : `<br><a href="${slugPath}/calendar.ics" data-testid="event-ics">Add to my calendar</a>`}</div>
    <div data-testid="event-where"><span class="lk-label">Where</span>${venue.address
      ? `<b>${esc(venue.address)}</b><br><a href="${esc(venue.map)}" target="_blank" rel="noopener">Map and directions</a>`
      : `${venue.name ? `<b>${esc(venue.name)}</b><br>` : ""}<span data-testid="event-address-coming">${esc(ES.ADDRESS_COMING)}</span>`}</div></div>`;
  sec.about = e.description || editable
    ? `<div class="ev-sec" data-layer="about"><p class="ev-about"${editable ? ` data-st-edit="description" data-st-multi="1"` : ""}>${esc(e.description || "")}</p></div>` : "";

  const ticketsLevels = levels.filter(l => l.kind === "ticket" || l.kind === "sponsor");
  const seats = new Map();
  for (const l of ticketsLevels) seats.set(l.id, await evSeatsLeft(l));
  // FIX-69 item 4: the event's own limit counts too, so "How many" never offers a place it hasn't got.
  const CAP = require("./capacity");
  const evSeats = CAP.seats(e.capacity, e.capacity == null ? 0 : await CAP.placesTaken(query, e.org_id, e.id));
  const eventLeft = evSeats ? evSeats.left : null;
  // A ticket's places left: its own or the event's, whichever is fewer (null: no limit at all).
  const leftOf = l => { const own = seats.get(l.id); return own == null && eventLeft == null ? null : Math.min(...[own, eventLeft].filter(n => n != null)); };
  const rowsHtml = [];
  let buyable = 0;
  for (const l of ticketsLevels) {
    const f = facts.get(l.id);
    const left = leftOf(l);
    const soldOut = left === 0;
    const free = f.priceCents === 0 && l.kind === "ticket";
    const notOnSale = !free && !canTakeACard;
    const benefits = Array.isArray(l.benefits) ? l.benefits.filter(Boolean) : [];
    const lines = [];
    if (benefits.length) lines.push(esc(benefits.join(" · ")));
    if (claims(f) && !hiddenPart("tickets.deductible")) {
      lines.push(f.fmvCents > 0
        ? `${esc(money(f.fmvCents))} of each is what a guest receives, so ${esc(money(f.statedDeductibleCents))} is tax-deductible${f.memberStatedDeductibleCents != null ? `, or ${esc(money(f.memberStatedDeductibleCents))} at the member price` : ""}.`
        : `All ${esc(money(f.priceCents))} is tax-deductible: nothing is given in return.`);
    }
    if (f.memberPriceCents != null) lines.push(`Members pay ${esc(money(f.memberPriceCents))}, checked against the membership when you check out.`);
    if (left != null && !soldOut && left <= 10) lines.push(`${left} place${left === 1 ? "" : "s"} left.`);
    let buy;
    if (notOnSale) buy = `<span class="lk-small" data-testid="event-level-not-on-sale">${esc(NOT_ON_SALE[l.kind] || "")}</span>`;
    else if (soldOut) buy = `<span class="ev-pill-shut">Sold out</span>`;
    else {
      buyable++;
      const max = ES.placesOffered(left, null);
      buy = `<span class="ev-price">${free ? "Free" : esc(money(f.priceCents))}</span>
        <span class="ev-step"><button type="button" data-step="-1" aria-label="One fewer ${esc(l.name)}">−</button><input type="number" name="q_${esc(l.id)}" min="0" max="${max}" value="0" inputmode="numeric" aria-label="How many ${esc(l.name)}"${editable ? " readonly" : ""}><button type="button" data-step="1" aria-label="One more ${esc(l.name)}">+</button></span>`;
    }
    rowsHtml.push(`<div class="ev-row" data-level-kind="${esc(l.kind)}"${!notOnSale && !soldOut ? ` data-ticket data-price="${f.priceCents}" data-ded="${claims(f) && !hiddenPart("tickets.deductible") ? f.statedDeductibleCents : 0}"` : ""}>
      <div><h3>${esc(l.name)}</h3>${lines.map(x => `<p class="lk-small">${x}</p>`).join("")}
</div>
      <div class="ev-buy">${buy}</div></div>`);
  }
  // A sold-out row's waiting list is its own small form, after the ticket form (forms never nest).
  const soldOutLevels = ticketsLevels.filter(l => leftOf(l) === 0 && (facts.get(l.id).priceCents === 0 || canTakeACard));
  const waitHtml = soldOutLevels.map(l => `<details class="ev-wait" style="margin-top:14px"><summary>Join the waiting list for ${esc(l.name)}</summary>
    <form method="post" ${editable ? "" : 'target="_top"'} action="${slugPath}/waitlist"><input type="hidden" name="levelId" value="${esc(l.id)}"><input class="lk-hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
    <p class="lk-small">Leave your name and ${esc(kit.mark.name || "the organization")} will be in touch if a place comes free. Nothing is charged.</p>
    <input name="name" required autocomplete="name" placeholder="Your name" aria-label="Your name"><input name="email" type="email" required autocomplete="email" placeholder="Email" aria-label="Email">
    <button class="lk-btn" type="submit">Put me on the waiting list</button></form></details>`).join("");

  const anyFree = ticketsLevels.some(l => facts.get(l.id).priceCents === 0 && l.kind === "ticket");
  const allFree = ticketsLevels.length > 0 && ticketsLevels.every(l => facts.get(l.id).priceCents === 0);
  const action = allFree ? "register" : "checkout";
  sec.tickets = door.closed
    ? (door.archived || ticketsLevels.length ? `<div class="ev-sec" data-layer="tickets" data-testid="event-closed"><p class="lk-small">${door.words}</p></div>` : "")
    : ticketsLevels.length ? `<div class="ev-sec" data-layer="tickets" data-testid="event-tickets">
      <form id="ev-tickets" method="post" ${!editable ? 'target="_top"' : ""} action="${slugPath}/${action}">
        <input class="lk-hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
        ${rowsHtml.join("")}
        ${buyable ? `<div class="ev-who"><input name="name" required autocomplete="name" placeholder="Your name" aria-label="Your name"><input name="email" type="email" required autocomplete="email" placeholder="Email" aria-label="Email"></div>
        <div class="ev-total"><div><output id="ev-total" data-testid="event-total" aria-live="polite">${anyFree && allFree ? "Free" : "$0"}</output>
          <p class="lk-small" id="ev-ded" data-testid="event-deductible-total"></p>
          <p class="lk-small" id="ev-one" hidden>One kind of ticket per checkout. Buy this one, then come back for the other.</p></div>
          <button class="lk-btn" type="submit" data-testid="event-get-tickets">${allFree ? "Register" : "Get tickets"}</button></div>` : ""}
      </form>${waitHtml}</div>` : "";

  // The photographs from the night, once it is over.
  const photos = (Array.isArray(e.gallery) ? e.gallery : []).filter(p => /^\/portal-assets\/pa_[a-f0-9]{24}$/.test(String(p && p.path || "")));
  const gallery = isOver && photos.length ? `<div class="ev-sec"><h2 style="font-size:1.6rem;margin-bottom:12px">On the night</h2><div class="ev-gallery" data-testid="event-gallery">${photos.map(p =>
    `<a href="${esc(p.path)}?w=1920" target="_blank" rel="noopener"><img src="${esc(p.path)}?w=640" alt="${esc(p.caption || "")}" loading="lazy"></a>`).join("")}</div></div>` : "";

  const notes = [
    example ? `<div class="lk-note" data-testid="event-example" role="note">${esc(example)}</div>` : "",
    q.problem ? `<div class="lk-note" role="alert">${esc(String(q.problem).slice(0, 200))}</div>` : "",
    q.waitlisted === "1" ? `<div class="lk-note">You are on the waiting list. ${esc(kit.mark.name || "The organization")} will be in touch if a place comes free.</div>` : "",
    q.gave === "1" ? `<div class="lk-note">Thank you. Your gift went through, and your receipt is on its way by email.</div>` : "",
  ].join("");
  const order = tree.filter(s => !s.hidden && s.id !== "footer").map(s => s.id);
  const pic = PIC.readPicture({ url: e.hero_image_url, ...(e.hero_meta || {}) });
  const photo = LH.photoHtml(e.hero_image_url, { cls: "ev-photo", alt: (e.hero_meta && e.hero_meta.alt) || e.name, width: 1600,
    focus: pic ? PIC.focusCss(pic) : "50% 50%", inert: editable, attrs: (editable ? ` data-st-photo="cover"` : "") + ` data-layer="hero" data-testid="look-hero"` });
  const give = canTakeACard && kit.orgSlug && !door.archived ? `<a class="lk-pill" href="/give/${esc(kit.orgSlug)}">Give</a>` : "";
  const body = `<div class="ev">${shown("hero") ? photo : ""}<div class="ev-side">
      <div class="lk-nav">${LH.markHtml(kit)}${give}</div>
      ${notes}
      ${order.map(id => sec[id] || "").join("")}
      ${gallery}
      <p class="lk-small">${door.archived ? "" : canTakeACard ? `Your card is taken by ${esc(kit.mark.name || "the organization")}'s own payment account. Steward never holds the money and never sees the card.`
        : isOver ? "" : `Registering here tells ${esc(kit.mark.name || "the organization")} you are coming. Nothing is charged on this page.`}</p>
    </div></div>
    ${shown("footer") ? LH.footerHtml(kit, { hideTax: hiddenPart("footer.tax") }) : ""}`;
  return LH.pageHtml(kit, { title: `${e.name} · ${kit.mark.name}`, css: CSS, body, script: editable ? "" : SCRIPT });
}

module.exports = { lookEventHtml };
