// ONBOARD-4 item 3, BOOK-1, LANDING-6 item 5 · /book, TALK WITH US, THE WEBSITE'S ONE ACTION.
//
// Nobody signs up cold: every org that signs does it after a call with Jonathan. LANDING-6 restyles
// the page to the approved prototype: the meadow and the headline at left, the dark "Pick a time"
// card at right with a gold button. It is a restyle, not a new booking path: every "Book a
// conversation" on the site comes here, and this card books through booking/slots.jsx (the one
// adapter to the tool that holds Jonathan's slots), never a second Calendly path.
//
// The card: Your name, Work email, Organization and Using today, then See open times.
//   With times to read (GET /public/book/times, read from the booking tool by the server), the
//   next weekdays and the intro call's open times open on the card; Book sends the form (POST
//   /public/book: the deal in the sales CRM with her answers and partner code, server/admin/sales/
//   booking.js) with her time, and the tool books it or opens that time on its own page, prefilled,
//   for her last click (SlotFrame).
//   With no times to read (not connected, or the read failed: TimesFailed says which), See open
//   times sends the form and the tool's own calendar opens inline with her name and email filled in
//   (SlotPicker). SALES-4's calendar read moves her deal to Meeting booked when the event appears.
// A booking the tool confirms shows "You're booked." The tool sends the invite and the reminder;
// Steward sends her nothing.
//
// /book?partner=<code> shows "Recommended by <partner>" above the card when the code is known.
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { API } from "../../api";
import { track } from "../../lib/analyticsDoor";   // ANALYTICS-1: the /book funnel, never her answers
import { SlotFrame, SlotPicker, SLOW_MS, DIRECT_WORDS, EMAIL_LINE, prefilled } from "../booking/slots";
import { BOOKING_URL } from "../booking/config";
import { Pic } from "../front/pics";

export const BOOK_FALLBACK = "That did not go through. Please email jonathan@stewardapp.dev and he will set up a time with you.";
const USING = ["Spreadsheets", "Salesforce", "Bloomerang", "DonorPerfect", "Neon", "Something else", "Nothing yet"];
const FINE = "You'll get a calendar invite and a reminder. Nothing else.";

// "Book Tue, Dec 1 at 10:30 AM"
const bookWords = (day, slot) => `Book ${day.dow}, ${day.mon} ${day.day} at ${slot.time} ${slot.ampm}`;
// HONEST-4 item 7: when the times can't be read, the page says so at once, with the calendar's link.
export const TIMES_FAILED = "Times didn't load.";
// HONEST-5 item 5: the page says WHY there are no times, in the server's words. When nothing is
// connected ("Times aren't connected on staging.") a retry can't help, so there is none; when a read
// failed or was slow, Retry asks again, every time, and the calendar's link is always beside it.
function TimesFailed({ href, words, onRetry }) {
  return <p className="bk-none" role="status" data-book-failed data-book-reason={onRetry ? "failed" : "not-connected"}>{words || TIMES_FAILED}{" "}
    {onRetry && <><button type="button" className="bk-link" data-book-retry onClick={onRetry}>Retry</button>{" or "}</>}
    <a href={href} target="_blank" rel="noreferrer" data-book-failed-link>{onRetry ? DIRECT_WORDS.charAt(0).toLowerCase() + DIRECT_WORDS.slice(1) : DIRECT_WORDS}</a>. {EMAIL_LINE}</p>;
}

function Card({ code, partner }) {
  const [f, setF] = useState({ name: "", email: "", orgName: "", currentSystem: "", website: "" });
  const [t, setT] = useState(null);
  const [page, setPage] = useState(0);
  const [dayI, setDayI] = useState(0);
  const [slot, setSlot] = useState(null);
  const [state, setState] = useState("idle");   // idle · times (the open times on the card) · sending · open (last click on the tool) · link (no times: the tool's calendar, inline) · booked
  const [open, setOpen] = useState("");
  const [err, setErr] = useState("");
  const form = useRef(null);
  const set = k => e => setF({ ...f, [k]: e.target.value });
  const booked = useCallback(() => { setState("booked"); track("book_submitted", { stage: "booked", has_partner: !!code }); }, [code]);
  const started = useRef(false);
  const startedOnce = () => { if (!started.current) { started.current = true; track("book_form_started", { has_partner: !!code }); } };

  // HONEST-4 item 7: three weeks a page; "Later dates" asks for the next. No answer in 5 s, or no
  // times to read, and the card says why with the calendar's link: never a spinner.
  const [tries, setTries] = useState(0);   // HONEST-5 item 5: each Retry asks again
  const retry = () => { setT(null); setTries(n => n + 1); };
  useEffect(() => {
    let alive = true;
    const failed = { source: "unavailable", retry: true, link: BOOKING_URL };
    setT(x => (x && x.source === "calendly" ? { ...x, loading: true } : x));
    fetch(API + "/public/book/times?page=" + page).then(r => (r.ok ? r.json() : failed)).catch(() => failed)
      .then(j => { if (!alive) return; setT(j); setSlot(null); const first = (j.days || []).findIndex(d => d.slots.length); setDayI(first < 0 ? 0 : first); });
    const slow = setTimeout(() => { if (alive) setT(x => (x && !x.loading ? x : failed)); }, SLOW_MS);
    return () => { alive = false; clearTimeout(slow); };
  }, [page, tries]);

  const live = !!t && t.source === "calendly";
  const day = live ? t.days[dayI] : null;
  const who = { name: f.name.trim(), email: f.email.trim() };

  async function send() {
    setState("sending"); setErr("");
    try {
      const body = { name: who.name, orgName: f.orgName.trim(), email: who.email, currentSystem: f.currentSystem, website: f.website,
        partner: code || undefined, slot: live && slot ? slot.start : undefined };
      const r = await fetch(API + "/public/book", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (r.status === 409) { setState("times"); setSlot(null); setErr(d.message || "That time was just taken. Pick another one."); return; }
      if (!r.ok) throw new Error(d.message || BOOK_FALLBACK);
      track("book_submitted", { stage: d.booked ? "booked" : d.open ? "confirm" : "pick", has_partner: !!code });
      if (d.booked) setState("booked");
      else if (d.open) { setOpen(d.open); setState("open"); }
      else setState("link");
    } catch (x) {
      setState(live ? "times" : "idle"); setErr((x && x.message) || BOOK_FALLBACK);
    }
  }
  // See open times: the fields first (the browser says what is missing), then the times on the card,
  // or, with none to read, the form goes in and the tool's calendar opens with her name and email.
  function submit(e) {
    e.preventDefault();
    if (form.current && form.current.reportValidity && !form.current.reportValidity()) return;
    if (state === "idle" && live) { setState("times"); setErr(""); return; }
    if (live && !slot) { setErr("Pick a time first."); return; }
    send();
  }

  const head = <>
    <b className="sf tk-h">{state === "booked" ? "You're booked." : state === "open" ? "One last click" : "Pick a time"}</b>
    {partner && <p className="partner" data-book-partner>Recommended by {partner}</p>}
  </>;
  if (state === "booked") return <div className="tk" data-book-card data-book-state="booked"><div className="done">
    {head}<p>The calendar has sent you the invitation, and Jonathan will have read your answers before the call.</p><p className="note">{FINE}</p></div></div>;
  if (state === "open") return <div className="tk" data-book-card data-book-state="open">
    {head}<p className="note top">Confirm the time on the calendar below.</p>
    <SlotFrame src={open} onBooked={booked} />
    <p className="note">{FINE}</p>
  </div>;
  if (state === "link") return <div className="tk" data-book-card data-book-state="link">
    <b className="sf tk-h">Thanks. Now pick a time</b>
    <p className="note top">Half an hour on Google Meet, all times Eastern. Your name and email are filled in.</p>
    <SlotPicker name={who.name} email={who.email} onBooked={booked} />
    <p className="note">{FINE}</p>
  </div>;

  const picking = state === "times" || (state === "sending" && live);
  return <form className="tk" ref={form} onSubmit={submit} onFocus={startedOnce} data-book-card data-book-form data-book-source={t ? t.source : "loading"} data-book-state={state}>
    {head}
    <p className="note top">Half an hour on Google Meet, all times Eastern. Or email jonathan@stewardapp.dev and he&rsquo;ll find a time with you.</p>
    <div className="fg">
      <label htmlFor="book-name">Your name<input id="book-name" required name="name" autoComplete="name" placeholder="Your name" value={f.name} onChange={set("name")} /></label>
      <label htmlFor="book-email">Work email<input id="book-email" type="email" required name="email" autoComplete="email" placeholder="you@yourorg.org" value={f.email} onChange={set("email")} /></label>
      <label htmlFor="book-org">Organization<input id="book-org" required name="organization" autoComplete="organization" placeholder="Your organization" value={f.orgName} onChange={set("orgName")} /></label>
      <label htmlFor="book-system">Using today<select id="book-system" name="currentSystem" value={f.currentSystem} onChange={set("currentSystem")}><option value="">Choose one</option>{USING.map(u => <option key={u}>{u}</option>)}</select></label>
    </div>
    <label htmlFor="book-website" aria-hidden="true" style={{ position: "absolute", left: -10000, width: 1, height: 1, overflow: "hidden" }}>Website<input id="book-website" tabIndex={-1} autoComplete="off" name="website" value={f.website} onChange={set("website")} /></label>
    {t && t.source !== "calendly" && <TimesFailed href={prefilled(t.link || BOOKING_URL, who)} words={t.words} onRetry={t.retry === false ? null : retry} />}
    {live && picking && <div className="bk-times" data-book-times>
      <div className="bk-days" role="radiogroup" aria-label="Day" data-book-page-n={t.page || 0}>
        {t.days.map((d, i) => <button type="button" key={d.date} role="radio" aria-checked={i === dayI} data-book-day={d.date} data-open={d.slots.length}
          className={i === dayI ? "on" : ""} style={d.slots.length ? undefined : { opacity: 0.55 }} onClick={() => { setDayI(i); setSlot(null); }}>{d.dow}<b>{d.day}</b>{d.mon}</button>)}
      </div>
      <div className="bk-pages">
        {page > 0 ? <button type="button" className="bk-link" data-book-earlier onClick={() => setPage(p => p - 1)}>Earlier dates</button> : <span />}
        {t.more && <button type="button" className="bk-link" data-book-later onClick={() => setPage(p => p + 1)}>{t.loading ? "Loading…" : "Later dates"}</button>}
      </div>
      {day && day.slots.length ? <div className="bk-slots" role="radiogroup" aria-label="Time">
        {day.slots.map(s => <button type="button" key={s.start} role="radio" aria-checked={!!slot && slot.start === s.start} data-book-slot={s.start}
          aria-label={`${s.time} ${s.ampm}`} className={slot && slot.start === s.start ? "on" : ""} onClick={() => { setSlot(s); setErr(""); track("book_time_picked", { day_index: dayI }); }}>{s.time}</button>)}
      </div> : <p className="bk-none" data-book-day-none>{day ? `No open times on ${day.dow}, ${day.mon} ${day.day}${day.closed && day.closed !== "Blocked" ? ` (${day.closed})` : ""}. Pick another day or Later dates.` : "No open times in these three weeks."} Or email jonathan@stewardapp.dev and he will find one.</p>}
    </div>}
    {err && <p className="err" role="alert">{err}</p>}
    <button className="pick" type="submit" data-book-button data-mag disabled={state === "sending" || (picking && live && !slot)}>
      {state === "sending" ? "Sending…" : picking && live ? (slot ? bookWords(day, slot) : "Pick a time above") : "See open times"}</button>
    <p className="note">{picking && live ? FINE : "Opens Jonathan’s calendar with your name and email filled in."}</p>
  </form>;
}

export function Book() {
  const { search } = useLocation();
  const code = new URLSearchParams(search).get("partner") || "";
  const [partner, setPartner] = useState(null);
  useEffect(() => {
    if (!code) return undefined;
    let alive = true;
    fetch(API + "/public/book/partner/" + encodeURIComponent(code)).then(r => (r.ok ? r.json() : null))
      .then(j => { if (alive && j && j.name) setPartner(j.name); }).catch(() => {});
    return () => { alive = false; };
  }, [code]);

  return <section className="talk" data-book-page>
    <Pic k="meadow" alt="Horses grazing in a wide meadow below mountains" eager />
    <div className="wrap">
      <div>
        <span className="lbl">Talk with us</span>
        <h1 className="sf">Who did you mean <em className="mark">to call back?</em></h1>
        <p className="lead">Sit with us for half an hour. Tell us about your people, and we&rsquo;ll tell you honestly how we can serve you.</p>
      </div>
      <Card code={code} partner={partner} />
    </div>
  </section>;
}
