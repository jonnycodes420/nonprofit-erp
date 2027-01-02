// PARITY-2 Part 3 / EDITOR-1: THE PUBLIC EVENT PAGE, FROM THE STAFF SIDE.
//
// On the event screens (Events and Fundraising > Events) this is a card that
// says where the page is and opens it in the one editor (StewardEditor). In
// the editor the preview is the page /e/:slug sends (GET /events/:id/page/preview,
// the same function), with its name and description typed where they show
// and its photo clicked for its focus. The rail holds when it starts and
// ends, the page's address, the film, the cover photo and the photographs
// that appear once the night is over. Everything is one of the page's fields,
// saved through PUT /events/:id, the two photo routes, or the one picture door.
import { orgTodayCivil } from "../lib/orgToday";
import { useState, useEffect, useRef, useCallback } from "react";
import { MailTypeSwitches } from "./MailTypes";   // SEND-GATE-2: the same switch as Settings
import { apiFetch } from "../api";
import { T } from "./shared";
import { askConfirm } from "./ConfirmDialog";
import { errorMessage } from "../lib/domainError";
import { changes } from "../lib/eventChanges.js";   // FIX-168
import { resolveAssetUrl } from "../lib/assetUrl";
import StockPhotoPicker from "./StockPhotoPicker";
import PageCard from "./publicPages/PageCard";
import { usePageCards, useNear } from "./publicPages/PagePicture";
import { takeEventPage } from "../lib/openEventPage";
import StewardEditor, { RailSection, DeviceFrame, RailPhoto, useNarrow, railLabel, railInput, railQuietBtn, railNote, PAGE_SHELL } from "./StewardEditor";
import { toggleHidden } from "../../../shared/pageLayers";
import { suggestEventSlug, parseEventVideo, galleryShows, civil, VIDEO_HOSTS_SENTENCE } from "../../../shared/eventPage";

const btn = primary => ({ background: primary ? T.greenDk : T.white, color: primary ? T.onFill : T.ink, border: primary ? "none" : "1px solid " + T.bg3,
  borderRadius: 9, padding: "8px 14px", fontSize: 13, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" });
const head = { fontSize: 11, fontWeight: 800, color: T.ink3, marginBottom: 8 };
const FRAME_CSS = `
[data-st-edit]{outline:none;border-radius:4px;cursor:text;transition:box-shadow .12s}
[data-st-edit]:hover{box-shadow:0 0 0 1px ${T.greenLine}}
[data-st-edit]:focus{box-shadow:0 0 0 2px ${T.greenLine}}
[data-st-edit]:empty:before{content:attr(data-ph);color:${T.ink3}}
[data-st-photo]{cursor:crosshair;position:relative}
a,button,summary,input,select,textarea{pointer-events:none}
`;
const readFile = f => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(f); });

// The card on the event screens.
export function EventPageEditor({ eventId, isReadOnly, event = null, onClosed }) {
  const [ev, setEv] = useState(event);   // FIX-68: a screen that has just read the event hands it over
  const [open, setOpen] = useState(() => takeEventPage(eventId));
  const [msg, setMsg] = useState("");
  const [drawn, setDrawn] = useState(0);
  const box = useRef(null);
  const pages = usePageCards(`events&id=${encodeURIComponent(eventId)}`, ["org", "event"], drawn, useNear(box));   // FIX-68: the page itself, first; read once it is near the screen
  const load = useCallback(() => apiFetch(`/events/${eventId}`).then(setEv).catch(e => setMsg(errorMessage(e, "Could not load this event's page."))), [eventId]);
  useEffect(() => { if (event) setEv(event); else load(); }, [load, event]);
  if (!ev) return msg ? <div role="alert" style={{ fontSize: 13, color: T.ink }}>{msg}</div> : null;
  const published = !!ev.public_slug;
  const canceled = ev.status === "cancelled";   // FIX-313: the public page is closed
  return (
    <div ref={box} data-testid="event-page-editor" style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 14, padding: "16px 18px", color: T.ink }}>
      <div style={head}>The public page</div>
      <div style={{ marginBottom: 14 }}><PageCard card={pages.cards[0] || { id: eventId, title: ev.name }} brand={pages.brand} onEdit={() => setOpen(true)} editLabel={isReadOnly ? "See the page" : "Edit page"} noView={pages.cards[0] ? "No address to open yet." : null} /></div>
      <div style={{ fontSize: 13, color: T.ink3, marginBottom: 12, lineHeight: 1.55 }}>
        {/* EVENTS-4: a free ticket opens the page with no payments; paid tickets wait for them. */}
        {ev.archived_at
          ? <span data-testid="event-page-archived">{published
              ? <>This event is archived, so nobody can buy, register or give on its page. The page still opens at <a href={ev.public_page_url} target="_blank" rel="noreferrer" data-testid="event-page-link" style={{ color: T.greenText, fontWeight: 700, wordBreak: "break-all" }}>{ev.public_page_url}</a>. Bring the event back to open it again.</>
              : "This event is archived, and it has no public page."}</span>
          : canceled
          ? <span data-testid="event-page-canceled">{published
              ? <>This event is canceled, so its page at <b style={{ color: T.ink, wordBreak: "break-all" }}>{ev.public_page_url}</b> is closed.</>
              : "This event is canceled, and it has no public page."}</span>
          : ev.payments_connected === false && ev.has_free_ticket
          ? <span data-testid="event-page-free-open">{published
              ? <>Live at <a href={ev.public_page_url} target="_blank" rel="noreferrer" data-testid="event-page-link" style={{ color: T.greenText, fontWeight: 700, wordBreak: "break-all" }}>{ev.public_page_url}</a> for the free tickets: people register there now. </>
              : "Not published yet. Give it an address and people can register for the free tickets there. "}
              Paid tickets and sponsorships say "on sale once payments are connected" until you connect them in Settings.</span>
          : ev.payments_connected === false
          ? <span data-testid="event-page-not-open">{published ? <>Its address is <b style={{ color: T.ink, wordBreak: "break-all" }}>{ev.public_page_url}</b>, and it</> : "It"} reads "Not open yet" until payments are connected, the way your giving pages do. Connect them in Settings, then people can buy tickets, sponsor and give from it. A free ticket ($0) opens it now, for registering.</span>
          : published
          ? <>Live at <a href={ev.public_page_url} target="_blank" rel="noreferrer" data-testid="event-page-link" style={{ color: T.greenText, fontWeight: 700, wordBreak: "break-all" }}>{ev.public_page_url}</a>. People buy tickets, sponsor, give and add it to their calendar there.</>
          : "Not published yet. Give it an address and people can buy tickets, sponsor and give from it."}
      </div>
      <div style={{ marginTop: -6, marginBottom: 10 }}><MailTypeSwitches keys={["event_ticket", "waitlist_offer"]} from="event_editor" /></div>
      {open && <EventPageStudio eventId={eventId} isReadOnly={isReadOnly} onClose={() => { setOpen(false); load(); if (onClosed) onClosed(); setDrawn(n => n + 1); }} />}
    </div>
  );
}

// The event page in the one editor.
export function EventPageStudio({ eventId, isReadOnly, onClose }) {
  const narrow = useNarrow();
  const [ev, setEv] = useState(null);
  const [form, setForm] = useState(null);
  const [html, setHtml] = useState("");
  const [device, setDevice] = useState(narrow ? "phone" : "desktop");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [stockOpen, setStockOpen] = useState(false);
  const [focusAsk, setFocusAsk] = useState(0);
  const [lk, setLk] = useState(null);   // DONOR-2: the page's look, drafted, and its check
  const frameRef = useRef(null);
  const typing = useRef(false);
  const live = useRef(null);

  const load = useCallback(async () => {
    const e = await apiFetch(`/events/${eventId}`);
    setEv(e);
    setForm({ startTime: e.start_time || "", endTime: e.end_time || "", heroVideoUrl: e.hero_video_url || "",
      publicSlug: e.public_slug || suggestEventSlug(e.name, civil(e.date)), name: e.name || "", description: e.description || "" });
    return e;
  }, [eventId]);
  const redraw = useCallback(() => {
    if (typing.current) return;
    apiFetch(`/events/${eventId}/page/preview`).then(r => setHtml(r.html || "")).catch(e => setMsg(errorMessage(e, "The page could not be drawn.")));
  }, [eventId]);
  useEffect(() => { load().then(redraw).catch(e => setMsg(errorMessage(e, "Could not load this event's page."))); }, [load, redraw]);
  const loadLook = useCallback(() => apiFetch(`/events/${eventId}/page/look`).then(setLk).catch(() => setLk(null)), [eventId]);
  useEffect(() => { loadLook(); }, [loadLook]);

  const cover = ev && ev.hero_image_url ? { url: ev.hero_image_url, ...(ev.hero_meta || {}) } : null;
  live.current = { form, cover, ev };
  const setCover = async p => {
    setBusy(true); setMsg("");
    try {
      await apiFetch(`/pictures/event_cover/${eventId}`, { method: "PUT", body: JSON.stringify({ picture: p }) });
      await load(); redraw(); setMsg(p ? "The cover photo is on the page." : "The cover photo is off the page. It shows without one.");
    } catch (e) { setMsg(errorMessage(e, "That photo did not save.")); }
    setBusy(false);
  };
  const onLoad = () => {
    let doc = null;
    try { doc = frameRef.current && frameRef.current.contentDocument; } catch { doc = null; }
    if (!doc || !doc.body) return;
    const st = doc.createElement("style"); st.textContent = FRAME_CSS; if (doc.head) doc.head.appendChild(st);
    doc.querySelectorAll("[data-st-edit]").forEach(el => {
      if (isReadOnly) return;
      const key = el.getAttribute("data-st-edit"), multi = el.hasAttribute("data-st-multi");
      el.setAttribute("contenteditable", "plaintext-only"); el.setAttribute("role", "textbox");
      el.setAttribute("data-ph", key === "name" ? "The event's name" : "A few words about the event");
      const read = () => el.innerText.replace(/ /g, " ").replace(multi ? /\n{3,}/g : /\s*\n+\s*/g, multi ? "\n\n" : " ").trim();
      // FIX-168: only typing is a change. Reading the text off the page tidies its line ends, so a click alone looked like one
      // and put an older description back; and words typed back to what was drawn are what was saved, line ends and all.
      const drawn = read();
      el.addEventListener("input", () => { const now = read(); setForm(f => ({ ...f, [key]: now === drawn ? live.current.ev[key] || "" : now })); });
      el.addEventListener("focus", () => { typing.current = true; });
      el.addEventListener("blur", () => { typing.current = false; });
      el.addEventListener("keydown", e => { if (!multi && e.key === "Enter") { e.preventDefault(); el.blur(); } });
    });
    doc.addEventListener("click", e => {
      const a = e.target.closest && e.target.closest("a,form,summary"); if (a) e.preventDefault();
      const ph = e.target.closest && e.target.closest("[data-st-photo]");
      if (!ph || isReadOnly) return;
      const c = live.current.cover;
      if (!c) return;
      const r = ph.getBoundingClientRect();
      const fx = Math.round(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * 1000) / 1000;
      const fy = Math.round(Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) * 1000) / 1000;
      setCover({ ...c, fx, fy });
      setFocusAsk(n => n + 1);
    });
  };

  if (!ev || !form) return null;
  const published = !!ev.public_slug;
  const video = parseEventVideo(form.heroVideoUrl);
  const gallery = Array.isArray(ev.gallery) ? ev.gallery : [];
  const over = galleryShows({ date: ev.date, endDate: ev.end_date, today: orgTodayCivil() });
  const dirty = form.startTime !== (ev.start_time || "") || form.endTime !== (ev.end_time || "") || form.heroVideoUrl !== (ev.hero_video_url || "")
    || form.publicSlug !== (ev.public_slug || "") || form.name !== (ev.name || "") || form.description !== (ev.description || "");
  const save = async (body, ok) => {
    setBusy(true); setMsg("");
    try { if (body) await apiFetch(`/events/${eventId}`, { method: "PUT", body: JSON.stringify(body) }); const e = await load(); redraw(); setMsg(ok(e)); }
    catch (e) { setMsg(errorMessage(e, "That did not save.")); }
    setBusy(false);
  };
  // FIX-168: only what she changed is sent, so a word fixed here never puts back a date, reopens a canceled event or
  // brings back a page somebody took down. "The page shows it" only when it does: a canceled event's page is a 404, and
  // one waiting for payments reads "Not open yet".
  const saveAll = () => save(
    changes({ ...form, name: form.name || ev.name }, { startTime: ev.start_time, endTime: ev.end_time, heroVideoUrl: ev.hero_video_url, publicSlug: ev.public_slug, name: ev.name, description: ev.description }),
    e => (e.public_slug && e.status !== "cancelled" && e.public_page_open ? "Saved. The page shows it now." : "Saved."));
  const upload = async (files, ok) => {
    setBusy(true); setMsg("");
    try {
      for (const f of files) await apiFetch(`/events/${eventId}/photos`, { method: "POST", body: JSON.stringify({ image: await readFile(f) }) });
      await load(); redraw(); setMsg(ok);
    } catch (e) { setMsg(errorMessage(e, "That photograph did not upload.")); }
    setBusy(false);
  };
  const removePhoto = async p => {
    setBusy(true); setMsg("");
    try { await apiFetch(`/events/${eventId}/photos/remove`, { method: "POST", body: JSON.stringify({ path: p.path }) }); await load(); redraw(); setMsg("Removed from the gallery."); }
    catch (e) { setMsg(errorMessage(e, "That did not come off.")); }
    setBusy(false);
  };
  // DONOR-2: a look is drafted (the preview shows it) and goes live only with its own Publish.
  const lookCall = async (path, method, body, ok) => {
    setBusy(true); setMsg("");
    try { const r = await apiFetch(`/events/${eventId}/page/${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) }); setLk(r); redraw(); if (ok) setMsg(ok); }
    catch (e) { setMsg(errorMessage(e, "That did not save.")); loadLook(); }
    setBusy(false);
  };
  const lookBlocked = !!(lk && lk.look !== "classic" && lk.check && lk.check.blocked);
  const back = async () => { if (!dirty || await askConfirm({ title: "Leave without saving?", body: "Your changes to the page have not been saved.", yes: "Leave" })) onClose(); };

  const left = (
    <fieldset disabled={isReadOnly} style={{ border: "none", margin: 0, padding: 0, minWidth: 0 }}>
      <RailSection id="details" title="Details">
        <div style={railNote}>Type the event's name and description in the page.</div>
        <label style={railLabel}>Page address</label>
        <span style={{ display: "flex", alignItems: "center", gap: 4 }}><span style={{ fontSize: 13, color: T.ink3 }}>/e/</span>
          <input value={form.publicSlug} onChange={e => setForm({ ...form, publicSlug: e.target.value })} style={railInput} data-testid="event-slug" /></span>
        <div style={{ display: "flex", gap: 8 }}>
          <label style={{ flex: 1 }}><span style={railLabel}>Starts</span><input type="time" value={form.startTime} onChange={e => setForm({ ...form, startTime: e.target.value })} style={railInput} data-testid="event-start-time" /></label>
          <label style={{ flex: 1 }}><span style={railLabel}>Ends</span><input type="time" value={form.endTime} onChange={e => setForm({ ...form, endTime: e.target.value })} style={railInput} data-testid="event-end-time" /></label>
        </div>
      </RailSection>
      {lk && <RailSection id="look" title="Look">
        <div style={railNote}>How the page looks. Your colors, logo and photograph stay yours in every look.</div>
        <div role="radiogroup" aria-label="Look" style={{ display: "grid", gap: 6, marginTop: 8 }}>
          {lk.looks.map(o => {
            const on = lk.look === o.key;
            return <button key={o.key} type="button" role="radio" aria-checked={on} disabled={busy} data-testid={`event-look-${o.key}`}
              onClick={() => !on && lookCall("look", "PUT", { look: o.key }, null)}
              style={{ textAlign: "left", background: on ? T.gold50 : T.white, border: "1px solid " + (on ? T.greenLine : T.bg3), borderRadius: 9, padding: "8px 10px", cursor: "pointer", fontFamily: "inherit", color: T.ink }}>
              <div style={{ fontSize: 13, fontWeight: 700 }}>{o.label}</div>
              <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.4 }}>{o.blurb}</div>
            </button>;
          })}
        </div>
        {lk.drafted && <div style={{ ...railNote, marginTop: 8 }} data-testid="event-look-drafted">The preview shows your draft. The live page keeps {lk.looks.find(o => o.key === lk.live.look)?.label || "its look"} until you publish the look.</div>}
      </RailSection>}
      <RailSection id="cover" title="Cover photo" focus={focusAsk}>
        <RailPhoto value={cover} name={ev.name} testid="editor-cover-photo" onChange={setCover} onLibrary={() => setStockOpen(true)} />
        {form.heroVideoUrl && video && <div style={{ ...railNote, marginTop: 6 }}>A film is set, so the film shows at the top of the page in place of the photo.</div>}
      </RailSection>
      <RailSection id="film" title="Film" defaultOpen={!!form.heroVideoUrl}>
        <label style={{ ...railLabel, marginTop: 0 }}>A film for the top of the page (optional)</label>
        <input value={form.heroVideoUrl} placeholder="https://www.youtube.com/watch?v=..." onChange={e => setForm({ ...form, heroVideoUrl: e.target.value })} style={railInput} data-testid="event-video" />
        <div style={{ ...railNote, marginTop: 6, color: form.heroVideoUrl && !video ? T.ink : T.ink3 }}>
          {form.heroVideoUrl && !video ? `That link is not one the page can show. ${VIDEO_HOSTS_SENTENCE}` : "A film takes the place of the picture. It plays from YouTube's no-cookie player or Vimeo's do-not-track player."}
        </div>
      </RailSection>
      <RailSection id="gallery" title="Photographs from the night" defaultOpen={false}>
        <div style={railNote} data-testid="event-gallery-note">
          {over ? `${gallery.length} on the page now.` : `Add them whenever you have them. They appear on the page once the event is over${gallery.length ? `; ${gallery.length} waiting` : ""}.`}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(72px, 1fr))", gap: 6, margin: "8px 0" }}>
          {gallery.map(p => (
            <div key={p.path} style={{ position: "relative" }}>
              <img src={resolveAssetUrl(p.path) + "?w=320"} alt={p.caption || ""} title={p.caption || ""} style={{ display: "block", width: "100%", aspectRatio: "1", objectFit: "cover", borderRadius: 8 }} />
              {!isReadOnly && <button type="button" disabled={busy} onClick={() => removePhoto(p)} aria-label="Remove this photograph" data-testid="event-photo-remove"
                style={{ position: "absolute", top: 4, right: 4, background: T.white, color: T.ink, border: "1px solid " + T.bg3, borderRadius: 99, width: 24, height: 24, fontSize: 13, lineHeight: "20px", cursor: "pointer", padding: 0 }}>×</button>}
            </div>))}
        </div>
        {!isReadOnly && <label style={{ ...railQuietBtn, display: "inline-block" }}>Add photographs
          <input type="file" accept="image/*" multiple hidden data-testid="event-photos-file"
            onChange={e => { const f = [...e.target.files]; e.target.value = ""; if (f.length) upload(f.slice(0, 20), `${f.length} added to the gallery.`); }} /></label>}
      </RailSection>
    </fieldset>
  );
  return (
    <div data-testid="event-page-studio" style={{ ...PAGE_SHELL, zIndex: 390 }}>
      <StewardEditor kind="event" back={{ onClick: back, label: "Event" }} name={form.name || ev.name} badge="Event page"
        device={device} onDevice={setDevice}
        status={busy ? "Saving…" : dirty ? "Unsaved changes" : published && ev.archived_at ? "Archived" : ev.status === "cancelled" ? "Event canceled" : published ? "Live" : "Not published"}
        actions={[
          published && { id: "open", label: ev.archived_at || ev.status === "cancelled" ? "Open the page" : "Open the live page", onClick: () => window.open(ev.public_page_url, "_blank", "noopener") },
          published && !isReadOnly && { id: "unpublish", label: "Take the page down", testid: "event-page-unpublish", onClick: async () => {
            if (await askConfirm({ title: "Take the page down?", body: "Its address stops working, including any link already shared.", yes: "Take it down", danger: true })) save({ publicSlug: "" }, () => "The page is down. Nothing about the event changed.");
          } },
        ]}
        primary={isReadOnly ? null : { label: busy ? "Saving…" : published ? "Save the page" : "Publish the page", onClick: saveAll, disabled: busy || (published && !dirty), testid: "event-page-save" }}
        notice={msg ? <div role="status" data-testid="event-page-msg" style={{ background: T.gold50, color: T.ink, fontSize: 13, padding: "8px 16px", borderBottom: "1px solid " + T.gold300 }}>{msg}</div> : null}
        left={left}
        right={lk ? <BeforeYouPublish lk={lk} busy={busy} isReadOnly={isReadOnly} blocked={lookBlocked}
          onPublish={() => lookCall("look/publish", "POST", null, "The look is live on the page.")}
          onRevert={() => lookCall("look/revert", "POST", null, "The draft is gone. The page is as it was.")}
          onHide={id => lookCall("look", "PUT", { layers: toggleHidden(lk.layers, id) }, "Hidden on this page. Publish the look to take it off the live page.")} /> : null}
        rightTitle="Before you publish">
        <DeviceFrame device={device} narrow={narrow}>
          <iframe ref={frameRef} title="The event page" data-testid="event-page-preview" sandbox="allow-same-origin" srcDoc={html} onLoad={onLoad}
            style={{ display: "block", width: "100%", flex: 1, minHeight: 520, border: 0, background: T.onFill }} />
        </DeviceFrame>
      </StewardEditor>
      {stockOpen && <StockPhotoPicker current={cover} onClose={() => setStockOpen(false)} onPick={p => { setStockOpen(false); setCover(p); }} />}
    </div>
  );
}

// DONOR-2: every line the page prints, each with what makes it true, and the
// one Publish for the look. A false line blocks it; a warning never does.
function BeforeYouPublish({ lk, busy, isReadOnly, blocked, onPublish, onRevert, onHide }) {
  const c = lk.check || { lines: [], warnings: [] };
  return (
    <div data-testid="event-before-publish" style={{ padding: "14px 16px", color: T.ink }}>
      <div style={head}>Before you publish</div>
      {lk.look === "classic"
        ? <div style={railNote}>Classic prints what it always has. Choose a look to see every line it will print.</div>
        : <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 10 }}>
          {c.lines.map(l => (
            <li key={l.id} data-testid="event-check-line" data-ok={l.ok ? "yes" : "no"} style={{ fontSize: 13, lineHeight: 1.45 }}>
              <div style={{ fontWeight: 700 }}>{l.ok ? "✓ " : "✕ "}{l.says}</div>
              <div style={{ color: T.ink3 }}>{l.condition}</div>
              {!l.ok && l.fix && <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 4 }}>
                {l.fix.settings && <a href={l.fix.settings} style={{ color: T.greenText, fontWeight: 700 }} data-testid="event-check-fix-settings">Open Settings</a>}
                {l.fix.hide && !isReadOnly && <button type="button" disabled={busy} onClick={() => onHide(l.fix.hide)} data-testid="event-check-fix-hide"
                  style={{ background: "none", border: "none", padding: 0, color: T.greenText, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", fontSize: 13 }}>Hide the tax line on this page</button>}
              </div>}
            </li>))}
          {(c.warnings || []).map(w => (
            <li key={w.id} data-testid="event-check-warning" style={{ fontSize: 13, lineHeight: 1.45, color: T.ink3 }}>{w.text}</li>))}
        </ul>}
      {blocked && <div role="alert" data-testid="event-check-blocked" style={{ marginTop: 12, fontSize: 13, background: T.gold50, border: "1px solid " + T.gold300, borderRadius: 8, padding: "8px 10px" }}>{c.sentence}</div>}
      {!isReadOnly && lk.drafted && <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 14 }}>
        <button type="button" style={btn(true)} disabled={busy || blocked} title={blocked ? "Waits until every line above is true" : undefined} onClick={onPublish} data-testid="event-look-publish">Publish the look</button>
        <button type="button" style={btn(false)} disabled={busy} onClick={onRevert} data-testid="event-look-revert">Discard the draft</button>
      </div>}
    </div>
  );
}
