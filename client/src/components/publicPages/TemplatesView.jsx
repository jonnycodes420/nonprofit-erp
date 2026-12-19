// publicPages/TemplatesView.jsx · DONOR-1 item 3. WHAT ARE YOU MAKING?
//
// One catalog (shared/publicTemplates.js) read three ways: the search box, the
// sections with their counts, and the org's saved folders. In Giving pages,
// "Recommended for <org>" draws the four looks in the org's own words and
// photo (GET /public-pages/templates `sample`, the payload of its best giving
// page); "More looks" draws each look with each starter's words, at a medium
// size and with no kind-of-nonprofit label. Filters: Style and Made for.
//
// Picking a look applies it to the page being edited (?page=<id>, from the
// editor) and goes back there, or starts a new Draft page wearing it. An email
// opens in Communications, never a copy here. Every card is a picture of the real thing
// (PagePicture.jsx), and picking one opens it in its editor.
import { useMemo, useState } from "react";
import { apiFetch } from "../../api";
import { T } from "../shared";
import { catalog, searchCatalog, sectionCounts, SECTIONS } from "../../../../shared/publicTemplates.js";
import { card, eyebrow, inp, linkBtn, quietBtn, post, put, said } from "./ppParts";
import { PagePicture, EmailPicture } from "./PagePicture";
import { askEventPage } from "../../lib/openEventPage";
import DateInput from "../inputs/LazyDateInput";

import { editPageHref } from "../../lib/appUrls";
const BACK = "/app/publicpages?view=templates";

function Chip({ on, onClick, children }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      style={{ border: "1px solid " + (on ? T.ink : T.bg3), background: on ? T.bg2 : T.white, color: T.ink, borderRadius: 99,
        padding: "5px 12px", fontSize: 12.5, fontWeight: on ? 700 : 600, cursor: "pointer", fontFamily: "inherit", minHeight: 32 }}>{children}</button>
  );
}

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
      <button type="button" style={{ ...linkBtn, fontSize: 12.5, color: T.ink3 }} aria-expanded={open} onClick={() => setOpen(v => !v)}>Save to a folder</button>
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
function TemplateCard({ entry, picture, sample, brand, busy, onUse, folders, onFolderSaved, isReadOnly }) {
  const [asking, setAsking] = useState(false);
  const [ev, setEv] = useState({ name: "", date: "" });
  const email = entry.kind === "email", asks = !!(entry.make && entry.make.event);
  const use = () => (asks && !asking ? setAsking(true) : onUse(entry, ev));
  const label = `${entry.name}, as ${email ? "it arrives" : "donors see it"}`;
  const off = busy || isReadOnly, why = isReadOnly ? "Your role can read templates but not make one" : busy ? "Opening" : undefined;
  return (
    <div data-template={entry.id} style={{ ...card, padding: 10, display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
      <button type="button" data-testid="template-picture" aria-label={`Use ${entry.name}`} disabled={off} title={why} onClick={use}
        style={{ position: "relative", display: "block", width: "100%", border: "none", background: "none", padding: 0, cursor: off ? "default" : "pointer", font: "inherit", textAlign: "left" }}>
        {email ? <EmailPicture starterKey={entry.starterKey} ratio="43 / 50" label={label} /> : <PagePicture picture={picture} sample={sample} brand={brand} ratio="43 / 50" label={label} />}
        <span style={{ position: "absolute", top: 8, left: 8, background: T.white, color: T.ink, border: "1px solid " + T.bg3, borderRadius: 99, padding: "1px 8px", fontSize: 11, fontWeight: 700 }}>{email ? "Email" : "Page"}</span>
      </button>
      <div style={{ fontSize: 14, fontWeight: 700, color: T.ink, marginTop: 2 }}>{entry.name}</div>
      <div style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.45, flex: 1 }}>{entry.blurb}</div>
      {asking && (
        <div style={{ display: "grid", gap: 6 }}>
          <input style={{ ...inp, fontSize: 12.5 }} value={ev.name} maxLength={120} autoFocus onChange={e => setEv(v => ({ ...v, name: e.target.value }))} placeholder="What is the event called?" aria-label="Event name"/>
          <DateInput style={{ ...inp, fontSize: 12.5 }} value={ev.date} onChange={e => setEv(v => ({ ...v, date: e.target.value }))} aria-label="Event date"/>
        </div>
      )}
      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        {!isReadOnly && <button type="button" data-testid="template-use" style={{ ...linkBtn, fontSize: 13 }} disabled={busy || (asking && (!ev.name.trim() || !ev.date))}
          title={busy ? "Opening" : asking && (!ev.name.trim() || !ev.date) ? "Add its name and date first" : undefined} onClick={use}>{busy ? "Opening…" : asking ? "Make its page" : "Use this"}</button>}
        <SaveToFolder entry={entry} folders={folders} onSaved={onFolderSaved} isReadOnly={isReadOnly}/>
      </div>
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
      <div style={eyebrow}>Saved folders</div>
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

export default function TemplatesView({ data, brand, isReadOnly, onNavigate, editingPageId }) {
  const gp = (data && data.sample && data.sample.givingPage) || {};
  const org = { name: (data && data.org && data.org.name) || "", headline: gp.title || "" };
  const photo = (gp.look && gp.look.hero) || null;
  const screens = (data && data.screens) || {};
  const purposes = useMemo(() => (data && data.purposes) || [], [data]);
  const emails = useMemo(() => (data && data.emails) || [], [data]);
  const all = useMemo(() => catalog(purposes, emails), [purposes, emails]);
  const [folders, setFolders] = useState(() => (data && data.folders) || []);
  const [q, setQ] = useState("");
  const [section, setSection] = useState("giving");
  const [folder, setFolder] = useState(null);
  const [style, setStyle] = useState("");
  const [madeFor, setMadeFor] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");

  const found = searchCatalog(all, q);
  const counts = sectionCounts(found);   // the counts follow the search: each says what its section shows
  const inFolder = folder ? new Set((folders.find(f => f.id === folder) || {}).items || []) : null;
  const shown = found.filter(e => (inFolder ? inFolder.has(e.id) : (q ? true : e.section === section)));
  const looks = shown.filter(e => e.kind === "look" && (!style || e.style === style));
  const recommended = looks.filter(e => e.recommended && !madeFor);
  const more = looks.filter(e => !e.recommended && (!madeFor || e.madeFor === madeFor));
  const others = shown.filter(e => e.kind !== "look");
  const onFolderSaved = f => setFolders(fs => fs.map(x => (x.id === f.id ? f : x)));
  const mark = (gp.look && gp.look.mark) || {};
  const b = useMemo(() => ({ ...(brand || {}), name: org.name, town: mark.town || "" }), [brand, org.name, mark.town]);
  const own = (gp.look && gp.look.lede) || gp.story || "";
  const pictures = useMemo(() => Object.fromEntries(all.filter(e => e.kind === "look").map(e => [e.id, { look: e.look, headline: e.title || org.headline || org.name, lede: e.story || own, cta: "Give now", photo, starter: !!e.title }])), [all, org.headline, org.name, own, photo]);

  // A look applied to the page being edited, or a new Draft page wearing it.
  // Only the look changes: the page's words, fund, amounts and photos stay.
  const pick = async entry => {
    setBusy(entry.id); setErr("");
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
    } catch (e) { setErr(said(e, "The look could not be applied.")); setBusy(""); }
  };
  const openEntry = async (entry, ev) => {
    if (entry.kind === "look") return pick(entry);
    setBusy(entry.id); setErr("");
    try {
      if (entry.kind === "screen") {
        const sc = screens[entry.id] || {};
        if (sc.edit) { window.location.href = sc.edit; return; }   // she has this page: its own editor
        if (entry.make.event) {
          const made = await post("/events", { name: ev.name.trim(), date: ev.date, eventType: "community" });
          askEventPage(made.id); onNavigate("events", { eventId: made.id }); return;
        }
        const made = await post("/giving-pages", entry.make);
        window.location.href = `/portal-editor?page=${encodeURIComponent(made.id)}&back=${encodeURIComponent(BACK)}`; return;
      }
      // An email opens in Communications: the org's own copy of the starter.
      const r = await post("/email-templates", { starterKey: entry.starterKey });
      const id = (r && r.template && r.template.id) || (r && r.id);
      onNavigate("communications", { subtab: "templates", templateId: id, back: BACK });
    } catch (e) { setErr(said(e, entry.kind === "email" ? "The email could not be opened." : "The page could not be made.")); }
    setBusy("");
  };

  const grid = () => ({ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(200px, 100%), 1fr))", gap: 14 });
  const one = e => <TemplateCard key={e.id} entry={e} picture={e.kind === "look" ? pictures[e.id] : (screens[e.id] || {}).picture} sample={e.kind === "look" ? data.sample : null} brand={b}
    busy={busy === e.id} onUse={openEntry} folders={folders} onFolderSaved={onFolderSaved} isReadOnly={isReadOnly}/>;
  const showFilters = looks.length > 0 || (!q && !folder && section === "giving");
  return (
    <div data-testid="pp-templates" className="pp-templates" style={{ display: "grid", gridTemplateColumns: "minmax(200px, 240px) minmax(0, 1fr)", gap: 20 }}>
      <style>{"@media (max-width: 760px){.pp-templates{grid-template-columns:minmax(0,1fr)!important}}"}</style>
      <aside>
        <input type="search" style={inp} value={q} onChange={e => setQ(e.target.value)} placeholder="Search templates" aria-label="Search templates" data-testid="pp-search"/>
        <div style={{ ...eyebrow, margin: "16px 0 6px" }}>What are you making?</div>
        {SECTIONS.map(s => {
          const on = !folder && !q && section === s.key;
          return (
            <button key={s.key} type="button" data-section={s.key} aria-pressed={on} onClick={() => { setSection(s.key); setFolder(null); setQ(""); }}
              style={{ display: "flex", justifyContent: "space-between", width: "100%", background: on ? T.bg2 : "none", border: "none", borderLeft: "3px solid " + (on ? T.greenDk : "transparent"),
                padding: "7px 10px", fontSize: 13.5, fontWeight: on ? 700 : 600, color: T.ink, cursor: "pointer", fontFamily: "inherit", textAlign: "left" }}>
              <span>{s.label}</span><span style={{ color: T.ink3 }}>{counts[s.key]}</span>
            </button>
          );
        })}
        <Folders folders={folders} setFolders={setFolders} current={folder} onPick={setFolder} isReadOnly={isReadOnly}/>
      </aside>
      <section style={{ minWidth: 0 }}>
        {editingPageId && <div style={{ ...card, marginBottom: 12, fontSize: 13.5, color: T.ink }}>Picking a look for the page you are editing. Its words, fund, amounts and photos stay as they are.</div>}
        {err && <div role="alert" style={{ ...card, marginBottom: 12, fontSize: 13.5, color: T.ink }}>{err}</div>}
        {showFilters && (
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginBottom: 14 }} data-testid="pp-filters">
            <span style={{ ...eyebrow, marginRight: 4 }}>Style</span>
            {[["", "Any"], ["light", "Light"], ["dark", "Dark"]].map(([k, l]) => <Chip key={k || "any"} on={style === k} onClick={() => setStyle(k)}>{l}</Chip>)}
            <span style={{ ...eyebrow, margin: "0 4px 0 12px" }}>Made for</span>
            <Chip on={!madeFor} onClick={() => setMadeFor("")}>Anything</Chip>
            {purposes.map(p => <Chip key={p.key} on={madeFor === p.key} onClick={() => setMadeFor(p.key)}>{p.label}</Chip>)}
          </div>
        )}
        {recommended.length > 0 && (
          <div style={{ marginBottom: 22 }} data-testid="pp-recommended">
            <h2 style={{ fontSize: 17, fontWeight: 700, color: T.ink, margin: "0 0 10px" }}>Recommended for {org.name || "you"}</h2>
            <div style={grid()}>
              {recommended.map(one)}
            </div>
          </div>
        )}
        {more.length > 0 && (
          <div style={{ marginBottom: 22 }} data-testid="pp-more-looks">
            <h2 style={{ fontSize: 17, fontWeight: 700, color: T.ink, margin: "0 0 10px" }}>More looks</h2>
            <div style={grid()}>
              {more.map(one)}
            </div>
          </div>
        )}
        {others.length > 0 && (
          <div style={grid()}>
            {others.map(one)}
          </div>
        )}
        {shown.length === 0 && <div style={{ ...card, fontSize: 14, color: T.ink3 }}>{folder ? "This folder is empty. Save a template to it from its card." : "Nothing matches. Try fewer words."}</div>}
      </section>
    </div>
  );
}
