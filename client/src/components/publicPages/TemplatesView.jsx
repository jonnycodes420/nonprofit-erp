// publicPages/TemplatesView.jsx · DONOR-1 item 3, COMMS-4 item 3. WHAT ARE YOU MAKING?
//
// Communications' Templates tab: one library (shared/publicTemplates.js) of pages and emails side by side,
// read three ways: the search box, the sections with their counts, and the org's saved folders. Every card
// is a picture of the real thing (PagePicture.jsx) in the org's own logo, colors and photos. A section with
// nothing in it isn't listed. Chips narrow to pages or emails; the Look menu narrows pages to one look.
//
// Picking a look applies it to the page being edited (?page=<id>, from the editor) and goes back there, or
// starts a new Draft page wearing it. An email opens ready to send, as a draft campaign (FIX-322); a one-person
// email opens in the email editor, where its draft is made. Money's
// screen; Communications shows it through lib/commsParts.js.
import { useMemo, useState } from "react";
import { apiFetch } from "../../api";
import { T } from "../shared";
import { catalog, inSection, inTwoSentence, searchCatalog, sectionCounts, SECTIONS } from "../../../../shared/publicTemplates.js";
import { LOOKS, NEW_LOOKS } from "../../../../shared/looks.js";
import { ADMIN_MAKES, signedInAdmin, mayMakePage } from "../../lib/pageEditor";
import { card, eyebrow, h2, inp, linkBtn, MediumTag, Pill, pillSelect, quietBtn, post, put, said, textBtn } from "./ppParts";
import { PagePicture, EmailPicture } from "./PagePicture";
import { askEventPage } from "../../lib/openEventPage";
import { askCampaign } from "../../lib/openCampaign";
import { offerUndo } from "../EditHistory";
import DateInput from "../inputs/LazyDateInput";

import { editPageHref } from "../../lib/appUrls";
const BACK = "/app/communications?subtab=templates";

function SaveToFolder({ entry, folders, onSaved, isReadOnly }) {
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState("");
  if (isReadOnly) return null;
  const toggle = async f => {
    setErr("");
    const has = (f.items || []).includes(entry.id);
    try {
      const r = await put(`/public-pages/folders/${encodeURIComponent(f.id)}`, has ? { remove: entry.id } : { add: entry.id });
      if (r && r.folder) onSaved(r.folder);
      setOpen(false);
    } catch (e) { setErr(said(e, "It could not be saved to that folder.")); }
  };
  return (
    <span style={{ position: "relative" }}>
      <button type="button" style={{ ...textBtn, fontWeight: 600, color: T.ink3 }} aria-expanded={open} onClick={() => setOpen(v => !v)}>Save to a folder</button>
      {open && (
        <div style={{ position: "absolute", zIndex: 5, top: 22, left: 0, ...card, padding: 8, minWidth: 190, boxShadow: T.shadow }}>
          {folders.length === 0 && <div style={{ fontSize: 12.5, color: T.ink3, padding: 4 }}>Make a folder first, under Saved folders.</div>}
          {folders.map(f => (
            <button key={f.id} type="button" onClick={() => toggle(f)} aria-pressed={(f.items || []).includes(entry.id)}
              style={{ display: "block", width: "100%", textAlign: "left", background: "none", border: "none", padding: "6px 4px", fontSize: 13, color: T.ink, cursor: "pointer", fontFamily: "inherit" }}>
              {(f.items || []).includes(entry.id) ? "✓ " : ""}{f.name}
            </button>
          ))}
          {err && <div role="alert" style={{ fontSize: 12, color: T.ink }}>{err}</div>}
        </div>
      )}
    </span>
  );
}

// One card for everything on offer (FIX-68, F12): a tall picture of the real page or email, what
// kind it is, its name and one line. The picture and "Use this" both open it in its editor.
function TemplateCard({ entry, picture, sample, brand, busy, refused = "", onUse, folders, onFolderSaved, isReadOnly, mayMake }) {
  const [asking, setAsking] = useState(false);
  const [ev, setEv] = useState({ name: "", date: "" });
  const email = entry.kind === "email", asks = !!(entry.make && entry.make.event);
  const use = () => (asks && !asking ? setAsking(true) : onUse(entry, ev));
  const label = `${entry.name}, as ${email ? "it arrives" : "donors see it"}`;
  const off = busy || isReadOnly || !mayMake, why = !isReadOnly && !mayMake ? ADMIN_MAKES : isReadOnly ? "Your role can read templates but not make one" : busy ? "Opening" : undefined;
  return (
    <div data-template={entry.id} data-medium={email ? "email" : "page"} style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
      <button type="button" data-testid="template-picture" aria-label={`Use ${entry.name}`} disabled={off} title={why} onClick={use}
        style={{ position: "relative", display: "block", width: "100%", border: "1px solid " + T.hair, borderRadius: 14, overflow: "hidden", background: T.bgDeep, padding: 0, cursor: off ? "default" : "pointer", font: "inherit", textAlign: "left" }}>
        <MediumTag medium={email ? "email" : "page"}/>
        {email ? <EmailPicture starterKey={entry.starterKey} ratio="43 / 50" label={label} style={{ borderRadius: 0, border: "none" }} /> : <PagePicture picture={picture} sample={sample} brand={brand} ratio="43 / 50" label={label} style={{ borderRadius: 0, border: "none" }} />}
      </button>
      <div style={{ fontSize: 14.5, fontWeight: 700, color: T.ink, marginTop: 6 }}>{entry.name}</div>
      <div style={{ fontSize: 13, color: T.ink3, lineHeight: 1.45, flex: 1 }}>{entry.blurb}</div>
      {asking && (
        <div style={{ display: "grid", gap: 6 }}>
          <input style={{ ...inp, fontSize: 12.5 }} value={ev.name} maxLength={120} autoFocus onChange={e => setEv(v => ({ ...v, name: e.target.value }))} placeholder="What is the event called?" aria-label="Event name"/>
          <DateInput style={{ ...inp, fontSize: 12.5 }} value={ev.date} onChange={e => setEv(v => ({ ...v, date: e.target.value }))} aria-label="Event date"/>
        </div>
      )}
      <div style={{ display: "flex", gap: 7, alignItems: "center", flexWrap: "wrap" }}>
        {!isReadOnly && !mayMake && <span style={{ fontSize: 13, color: T.ink3 }}>{ADMIN_MAKES}</span>}
        {!isReadOnly && mayMake && <button type="button" data-testid="template-use" style={textBtn} disabled={busy || (asking && (!ev.name.trim() || !ev.date))}
          title={busy ? "Opening" : asking && (!ev.name.trim() || !ev.date) ? "Add its name and date first" : undefined} onClick={use}>{busy ? "Opening…" : asking ? "Make its page" : "Use this"}</button>}
        {!isReadOnly && <span aria-hidden="true" style={{ color: T.ink3 }}>&middot;</span>}
        <SaveToFolder entry={entry} folders={folders} onSaved={onFolderSaved} isReadOnly={isReadOnly}/>
      </div>
      {refused && <div role="alert" data-testid="template-refused" style={{ fontSize: 13, color: T.ink, lineHeight: 1.45, borderLeft: "3px solid " + T.gold500, paddingLeft: 8 }}>{refused}</div>}
    </div>
  );
}

function Folders({ folders, setFolders, current, onPick, isReadOnly }) {
  const [name, setName] = useState("");
  const [err, setErr] = useState("");
  const add = async () => {
    const n = name.trim();
    if (!n) return;
    setErr("");
    try {
      const r = await post("/public-pages/folders", { name: n });
      if (r && r.folder) setFolders(fs => [...fs, r.folder]);
      setName("");
    } catch (e) { setErr(said(e, "The folder could not be made.")); }
  };
  const remove = async f => {
    setErr("");
    try {
      await apiFetch(`/public-pages/folders/${encodeURIComponent(f.id)}`, { method: "DELETE" });
      setFolders(fs => fs.filter(x => x.id !== f.id));
      if (current === f.id) onPick(null);
    } catch (e) { setErr(said(e, "The folder could not be deleted.")); }
  };
  return (
    <div data-testid="pp-folders" style={{ marginTop: 18 }}>
      <div className="eyebrow" style={eyebrow}>Saved</div>
      {folders.length === 0 && <div style={{ fontSize: 12.5, color: T.ink3, margin: "6px 0", lineHeight: 1.45 }}>None yet. A folder keeps the templates your team reaches for.</div>}
      {folders.map(f => (
        <div key={f.id} style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button type="button" onClick={() => onPick(current === f.id ? null : f.id)} aria-pressed={current === f.id} data-folder={f.id}
            style={{ flex: 1, display: "flex", justifyContent: "space-between", textAlign: "left", background: current === f.id ? T.bg2 : "none", border: "none", borderRadius: 6, padding: "6px 8px", fontSize: 13, fontWeight: current === f.id ? 700 : 600, color: T.ink, cursor: "pointer", fontFamily: "inherit" }}>
            <span>{f.name}</span><span style={{ color: T.ink3 }}>{(f.items || []).length}</span>
          </button>
          {!isReadOnly && <button type="button" aria-label={`Delete folder ${f.name}`} onClick={() => remove(f)} style={{ ...linkBtn, fontSize: 12, color: T.ink3 }}>Delete</button>}
        </div>
      ))}
      {!isReadOnly && (
        <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
          <input style={{ ...inp, fontSize: 12.5 }} value={name} maxLength={60} onChange={e => setName(e.target.value)} placeholder="New folder" aria-label="New folder name"
            onKeyDown={e => { if (e.key === "Enter") add(); }}/>
          <button type="button" style={{ ...quietBtn, minHeight: 34, padding: "5px 10px" }} onClick={add}>Add</button>
        </div>
      )}
      {err && <div role="alert" style={{ fontSize: 12, color: T.ink, marginTop: 6 }}>{err}</div>}
    </div>
  );
}

export default function TemplatesView({ data, brand, isReadOnly, onNavigate, editingPageId, startSection }) {
  const gp = (data && data.sample && data.sample.givingPage) || {};
  const org = { name: (data && data.org && data.org.name) || "", headline: gp.title || "" };
  const photo = (gp.look && gp.look.hero) || null;
  const screens = (data && data.screens) || {};
  const isAdmin = signedInAdmin();
  const purposes = useMemo(() => (data && data.purposes) || [], [data]);
  const emails = useMemo(() => (data && data.emails) || [], [data]);
  const all = useMemo(() => catalog(purposes, emails), [purposes, emails]);
  const [folders, setFolders] = useState(() => (data && data.folders) || []);
  const [q, setQ] = useState("");
  const [section, setSection] = useState(() => (SECTIONS.some(s => s.key === startSection) ? startSection : editingPageId ? "giving" : "all"));
  const [folder, setFolder] = useState(null);
  const [medium, setMedium] = useState("");   // "", page or email
  const [look, setLook] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState(null);   // { id, words }: FIX-72, said on the card that was pressed, never at a top she has scrolled past

  const found = searchCatalog(all, q);
  const counts = sectionCounts(found);   // the counts follow the search: each says what its section shows
  const inTwo = inTwoSentence(found);
  const inFolder = folder ? new Set((folders.find(f => f.id === folder) || {}).items || []) : null;
  const inHere = found.filter(e => (inFolder ? inFolder.has(e.id) : q || section === "all" ? true : inSection(e, section)));
  // An email wears the look of its page or the org's own, so a look narrows the pages.
  const lookOf = e => (e.kind === "look" ? e.look : e.kind === "screen" ? ((screens[e.id] || {}).picture || {}).look : null);
  const shown = inHere.filter(e => (!medium || (medium === "email") === (e.kind === "email")) && (!look || lookOf(e) === look));
  const rows = SECTIONS.filter(s => counts[s.key] > 0);
  const here = SECTIONS.find(s => s.key === section);
  const title = inFolder ? (folders.find(f => f.id === folder) || {}).name : q ? `${shown.length} ${shown.length === 1 ? "match" : "matches"} for "${q}"` : here ? here.label : "All templates";
  const line = inFolder ? "The templates you saved here." : q ? "Pages and emails, from every kind." : here ? here.line : "Every page and email Steward can start you with, in your logo, colors and photos.";
  const onFolderSaved = f => setFolders(fs => fs.map(x => (x.id === f.id ? f : x)));
  const mark = (gp.look && gp.look.mark) || {};
  const b = useMemo(() => ({ ...(brand || {}), name: org.name, town: mark.town || "" }), [brand, org.name, mark.town]);
  const own = (gp.look && gp.look.lede) || gp.story || "";
  const pictures = useMemo(() => Object.fromEntries(all.filter(e => e.kind === "look").map(e => [e.id, { look: e.look, headline: e.title || org.headline || org.name, lede: e.story || own, cta: "Give now", photo, starter: !!e.title }])), [all, org.headline, org.name, own, photo]);

  // A look applied to the page being edited, or a new Draft page wearing it.
  // Only the look changes: the page's words, fund, amounts and photos stay.
  const pick = async entry => {
    setBusy(entry.id); setErr(null);
    try {
      let id = editingPageId;
      if (!id) {
        // A new page is born wearing the look (one write); an existing page drafts it.
        const made = await post("/giving-pages", { ...(entry.purpose ? { template: entry.purpose } : { title: org.name ? `Give to ${org.name}` : "Give today" }), look: entry.look });
        id = made && (made.id || (made.page && made.page.id));
      } else {
        await put(`/giving-pages/${encodeURIComponent(id)}/page/settings`, { settings: { design: { look: entry.look } } });
      }
      window.location.href = editPageHref("page=" + encodeURIComponent(id), BACK);
    } catch (e) { setErr({ id: entry.id, words: said(e, "The look could not be applied.") }); setBusy(""); }
  };
  const openEntry = async (entry, ev) => {
    if (entry.kind === "look") return pick(entry);
    setBusy(entry.id); setErr(null);
    try {
      if (entry.kind === "screen") {
        const sc = screens[entry.id] || {};
        if (sc.edit) { window.location.href = `${sc.edit}&back=${encodeURIComponent(BACK)}`; return; }   // she has this page: its own editor
        if (entry.make.thanks) { setErr({ id: entry.id, words: "The thank-you page comes with a giving page. Start your giving page first: pick a look under Giving pages." }); setBusy(""); return; }
        if (entry.make.event) {
          const made = await post("/events", { name: ev.name.trim(), date: ev.date, eventType: "community" });
          askEventPage(made.id); onNavigate("events", { eventId: made.id }); return;
        }
        const made = await post("/giving-pages", entry.make);
        window.location.href = `/portal-editor?page=${encodeURIComponent(made.id)}&back=${encodeURIComponent(BACK)}`; return;
      }
      // An email: the org's own copy of the starter. FIX-322: one that goes to many people opens as a campaign, with Send at
      // the top right, and pressed twice it is one copy and one draft. A one-person email opens where its draft is made.
      const r = await post("/email-templates", { starterKey: entry.starterKey, reuse: true });
      const tpl = (r && r.template) || r || {}, id = tpl.id;
      if (!tpl.personKind) {
        const c = await post("/campaigns/from-template", { templateId: id, name: tpl.name, reuse: true })
          .catch(e => { if ([403, 404].includes(e && e.status)) return null; throw e; });   // campaigns aren't this person's: the copy opens, as before
        if (c && !c.reused) offerUndo({ message: c.sentence, undoAction: () => apiFetch(`/campaigns/${c.id}`, { method: "DELETE" }) }, "campaign");
        if (c) { askCampaign(c.id, { toTemplates: true, said: c.reused ? c.sentence : null }); onNavigate("communications", { subtab: "campaigns", campaignId: c.id }); return; }
      }
      onNavigate("communications", { subtab: "templates", templateId: id, back: BACK });
    } catch (e) { setErr({ id: entry.id, words: said(e, entry.kind === "email" ? "The email could not be opened." : "The page could not be made.") }); }
    setBusy("");
  };

  const one = e => <TemplateCard key={e.id} entry={e} picture={e.kind === "look" ? pictures[e.id] : (screens[e.id] || {}).picture} sample={e.kind === "look" ? data.sample : null} brand={b}
    busy={busy === e.id} refused={err && err.id === e.id ? err.words : ""} onUse={openEntry} folders={folders} onFolderSaved={onFolderSaved} isReadOnly={isReadOnly || (!!busy && busy !== e.id)} mayMake={mayMakePage(e, isAdmin)}/>;
  const pick1 = k => { setSection(k); setFolder(null); setQ(""); };
  const row = (key, label, n) => {
    const on = !folder && !q && section === key;
    return (
      <button key={key} type="button" data-section={key} aria-pressed={on} onClick={() => pick1(key)}
        style={{ display: "flex", justifyContent: "space-between", width: "100%", background: on ? T.bg2 : "none", border: "none", borderLeft: "3px solid " + (on ? T.mark : "transparent"), borderRadius: 8,
          padding: "9px 10px", fontSize: 14, fontWeight: on ? 700 : 500, color: T.ink, cursor: "pointer", fontFamily: "inherit", textAlign: "left" }}>
        <span>{label}</span><span data-count style={{ color: T.ink3, fontWeight: 500, fontSize: 13 }}>{n}</span>
      </button>
    );
  };
  // On a phone the saved folders come after the pictures, so the first row is in view.
  const savedPart = <>
        <Folders folders={folders} setFolders={setFolders} current={folder} onPick={setFolder} isReadOnly={isReadOnly}/>
        <button type="button" data-testid="pp-saved-emails" onClick={() => onNavigate("communications", { subtab: "saved" })} style={{ ...textBtn, marginTop: 16, textAlign: "left" }}>Your saved emails and letters &rarr;</button>
  </>;
  return (
    <div data-testid="pp-templates" className="pp-templates">
      <style>{`.pp-templates{display:grid;grid-template-columns:212px minmax(0,1fr);gap:26px;}.pp-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(210px,100%),1fr));gap:20px 18px;}
        .pp-pick,.pp-narrow{display:none;}@media (max-width:768px){.pp-wide{display:none;}.pp-narrow{display:block;}.pp-templates{grid-template-columns:minmax(0,1fr);gap:14px;}.pp-rows{display:none;}.pp-pick{display:block;}.pp-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:16px 12px;}}`}</style>
      <aside>
        <input type="search" style={inp} value={q} onChange={e => { setQ(e.target.value); setFolder(null); }} placeholder="Search templates" aria-label="Search templates" data-testid="pp-search"/>
        <div className="eyebrow" style={{ ...eyebrow, margin: "16px 0 6px" }}>What are you making?</div>
        <div className="pp-rows">{row("all", "All", found.length)}{rows.map(s => row(s.key, s.label, counts[s.key]))}</div>
        <select className="pp-pick" aria-label="What are you making?" value={section} onChange={e => pick1(e.target.value)} style={{ ...pillSelect, width: "100%", borderRadius: 10 }}>
          <option value="all">All ({found.length})</option>{rows.map(s => <option key={s.key} value={s.key}>{s.label} ({counts[s.key]})</option>)}
        </select>
        {inTwo && <p data-testid="pp-in-two" style={{ fontSize: 12, color: T.ink3, margin: "8px 0 0", lineHeight: 1.45 }}>{inTwo}</p>}
        <div className="pp-wide">{savedPart}</div>
      </aside>
      <section style={{ minWidth: 0 }}>
        <div style={{ display: "flex", gap: "10px 18px", alignItems: "flex-start", justifyContent: "space-between", flexWrap: "wrap", marginBottom: 16 }}>
          <div style={{ flex: "1 1 280px", minWidth: 0 }}><h2 data-testid="pp-title" style={h2}>{title}</h2><p style={{ fontSize: 13.5, color: T.ink3, margin: "4px 0 0", lineHeight: 1.5, maxWidth: 560 }}>{line}</p></div>
          <div data-testid="pp-filters" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Pill on={!medium} onClick={() => setMedium("")}>Pages and emails</Pill>
            <Pill on={medium === "page"} data-medium-pick="page" onClick={() => setMedium("page")}>Pages</Pill>
            <Pill on={medium === "email"} data-medium-pick="email" onClick={() => setMedium("email")}>Emails</Pill>
            {inHere.some(e => lookOf(e)) && <select aria-label="Look" data-testid="pp-look-pick" value={look} onChange={e => setLook(e.target.value)} style={pillSelect}>
              <option value="">Look: any</option>{NEW_LOOKS.map(k => <option key={k} value={k}>{LOOKS[k].label}</option>)}</select>}
          </div>
        </div>
        {editingPageId && <div style={{ ...card, marginBottom: 12, fontSize: 13.5, color: T.ink }}>Picking a look for the page you are editing. Its words, fund, amounts and photos stay as they are.</div>}
        {shown.length > 0 && <div className="pp-grid">{shown.map(one)}</div>}
        {shown.length === 0 && <div style={{ ...card, fontSize: 14, color: T.ink3 }}>{folder ? "This folder is empty. Save a template to it from its card." : q ? "Nothing matches. Try fewer words." : "Nothing here with that filter."}
          {(medium || look) && <> <button type="button" style={textBtn} onClick={() => { setMedium(""); setLook(""); }}>Show them all</button></>}</div>}
        <div className="pp-narrow">{savedPart}</div>
      </section>
    </div>
  );
}
