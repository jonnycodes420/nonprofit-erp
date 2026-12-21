// publicPages/BrandPhotos.jsx · DONOR-1 item 4. WHAT EVERY PUBLIC PAGE WEARS.
//
// The logo and its light version (for dark looks), the four brand colours with
// their contrast check, the words used everywhere (who signs, the reply-to, the
// tax line, "100% goes to…") and the photo library with upload.
//
// The contrast check is shared/looks.js brandCheck: the same function the donor
// page draws with, so what this screen says was adjusted IS what donors see.
// A colour she set is kept as she set it; donor pages adjust it where it can't
// be read, and this screen says so in a sentence per colour.
// No logo: the org's name as a wordmark in the display serif. No photos: a
// new page starts with Steward's, marked so. Never a broken image or Steward's logo.
import { LIGHT } from "../../theme/tokens";
import { useState } from "react";
import { T } from "../shared";
import Uploader, { IMAGE_MAX_BYTES } from "../Uploader";
import { AddPhotoForm } from "../MediaPicker";
import { Figure } from "../Figure";
import { PagePicture } from "./PagePicture";
import { resolveAssetUrl } from "../../lib/assetUrl";
import { brandCheck, BRAND_SLOTS, LOOKS, NEW_LOOKS } from "../../../../shared/looks.js";
import { card, DISPLAY, eyebrow, inp, linkBtn, primaryBtn, quietBtn, put, said, textBtn } from "./ppParts";

const HEX = /^#[0-9a-fA-F]{6}$/;
// Donor pages take no SVG (it can carry script) and no GIF.
const LOGO_ACCEPT = ["image/png", "image/jpeg", "image/webp"];

function Wordmark({ name, dark }) {
  return (
    <div style={{ height: 72, borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center", padding: "0 12px",
      background: dark ? T.inkFill : T.bg, color: dark ? T.onFill : T.ink, fontFamily: "'Lora', Georgia, serif", fontSize: 20, fontWeight: 600, textAlign: "center" }}>{name || "Your name"}</div>
  );
}

function SafeImg({ src, alt, style, fallback }) {
  const [bad, setBad] = useState(false);
  if (!src || bad) return fallback || null;
  return <img src={resolveAssetUrl(src, 400)} alt={alt} style={style} onError={() => setBad(true)}/>;
}

function LogoSlot({ title, says, value, dark, orgName, isAdmin, onSave }) {
  const [busy, setBusy] = useState(false);
  const save = async v => { setBusy(true); await onSave(v); setBusy(false); };
  return (
    <div style={{ flex: "1 1 240px", minWidth: 0 }}>
      <div style={{ fontSize: 13.5, fontWeight: 700, color: T.ink }}>{title}</div>
      <div style={{ fontSize: 12.5, color: T.ink3, margin: "2px 0 8px", lineHeight: 1.45 }}>{says}</div>
      <div style={{ background: dark ? T.inkFill : T.bg, borderRadius: 10, padding: 10, marginBottom: 8 }}>
        <SafeImg src={value} alt={`${orgName} ${title.toLowerCase()}`} style={{ display: "block", height: 52, maxWidth: "100%", objectFit: "contain", margin: "0 auto" }}
          fallback={<Wordmark name={orgName} dark={dark}/>}/>
      </div>
      {!value && <div style={{ fontSize: 12, color: T.ink3, marginBottom: 6 }}>No logo yet, so pages show your name in the display serif.</div>}
      {isAdmin && (
        <Uploader accept={LOGO_ACCEPT} acceptLabel="PNG, JPEG or WebP" maxBytes={IMAGE_MAX_BYTES} compact
          busy={busy} label="Drag a logo here, or browse" preview={null}
          onFile={({ dataUrl }) => save(dataUrl)}/>
      )}
      {isAdmin && value && <button type="button" style={{ ...linkBtn, marginTop: 6, fontSize: 12.5 }} disabled={busy} title={busy ? "Saving" : undefined} onClick={() => save(null)}>Remove</button>}
    </div>
  );
}

// The mark her pages wear: her logo, else her initial on her main color.
function Mark({ data, orgName }) {
  const initial = (String(orgName || "").match(/[A-Za-z0-9]/) || ["?"])[0].toUpperCase();
  const letter = <div aria-hidden="true" style={{ width: 72, height: 72, borderRadius: 99, background: T.inkFill, color: T.gold300, display: "grid", placeItems: "center", fontFamily: DISPLAY, fontSize: 32, flexShrink: 0 }}>{initial}</div>;
  return data.logo ? <SafeImg src={data.logo} alt={`${orgName} logo`} style={{ height: 72, maxWidth: 150, objectFit: "contain", flexShrink: 0 }} fallback={letter}/> : letter;
}

function LogoAndName({ data, orgName, canEdit, save }) {
  const [open, setOpen] = useState(false);
  const uses = data.uses;
  return (
    <div style={card} data-testid="pp-logo" data-brand-field="logo">
      <div className="eyebrow" style={eyebrow}>Logo and name</div>
      <div style={{ display: "flex", gap: 16, alignItems: "center", marginTop: 12 }}>
        <Mark data={data} orgName={orgName}/>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontFamily: DISPLAY, fontSize: 22, color: T.ink, lineHeight: 1.2, overflowWrap: "anywhere" }}>{orgName}</div>
          <div style={{ fontSize: 13, color: T.ink3, marginTop: 3 }}>{data.town ? `${data.town} \u00b7 ` : ""}{uses ? <>on <Figure variant="inline" value={uses.value} label="Pages and emails that wear your brand" source={{ key: "brand-uses", params: {} }} figureKey="brand.uses" why={false}/> {uses.value === 1 ? "page or email" : "pages and emails"}</> : null}</div>
          {canEdit && <button type="button" aria-expanded={open} onClick={() => setOpen(v => !v)} style={{ ...textBtn, marginTop: 4 }}>{open ? "Done" : data.logo ? "Change the logo" : "Add your logo"}</button>}
        </div>
      </div>
      {(open || !canEdit) && (
        <div style={{ display: "flex", gap: 18, flexWrap: "wrap", marginTop: 16 }}>
          <LogoSlot title="Main version" says="On light pages and in emails." value={data.logo} orgName={orgName} isAdmin={canEdit} onSave={v => save({ logo: v })}/>
          <LogoSlot title="Light version" says="On the dark looks, Evening and Bold. Without one, they show your name." value={data.logoLight} dark orgName={orgName} isAdmin={canEdit} onSave={v => save({ logoLight: v })}/>
        </div>
      )}
    </div>
  );
}

// The four looks, as her own page would wear them. The one she picks is what new pages and emails start in.
function YourLook({ data, orgName, canEdit, save }) {
  const [busy, setBusy] = useState("");
  const photo = (data.photos && data.photos[0]) || (data.stock && data.stock.photos[0]) || null;
  const pick = async k => { setBusy(k); await save({ look: k }, `${LOOKS[k].label}. New pages and emails start in it. Nothing you've already made changes.`); setBusy(""); };
  return (
    <div style={card} data-testid="pp-look">
      <div className="eyebrow" style={eyebrow}>Your look</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 10, marginTop: 12 }}>
        {NEW_LOOKS.map(k => {
          const on = data.look === k;
          return (
            <button key={k} type="button" data-look={k} aria-pressed={on} aria-label={`${LOOKS[k].label}. ${LOOKS[k].blurb}`} title={canEdit ? LOOKS[k].blurb : "An admin picks the look"} disabled={!canEdit || !!busy} onClick={() => pick(k)}
              style={{ padding: 2, background: "none", border: "2px solid " + (on ? T.greenLine : "transparent"), borderRadius: 11, cursor: canEdit ? "pointer" : "default", fontFamily: "inherit", textAlign: "center" }}>
              <PagePicture picture={{ look: k, headline: `Give to ${orgName}`, lede: "", cta: "Give now", photo: photo && { url: photo.url, alt: photo.alt } }} brand={{ ...data, name: orgName, town: data.town }} ratio="1 / 1" label={`${LOOKS[k].label} look`}/>
              <span style={{ display: "block", fontSize: 12.5, fontWeight: on ? 700 : 600, color: T.ink, padding: "5px 0 2px" }}>{LOOKS[k].label}</span>
            </button>
          );
        })}
      </div>
      <div style={{ fontSize: 13, color: T.ink3, marginTop: 8 }}>{data.look && LOOKS[data.look] ? `${LOOKS[data.look].label}. New pages and emails start in it.` : "None picked yet. A template brings its own look. A blank page starts in Classic until you pick one."}</div>
    </div>
  );
}

function Colours({ data, isAdmin, onSave }) {
  const [draft, setDraft] = useState(() => ({ ...data.colours }));
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const live = brandCheck(Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, HEX.test(v || "") ? v : ""])));
  const dirty = BRAND_SLOTS.some(s => (draft[s.key] || "") !== (data.colours[s.key] || ""));
  // A color she hasn't picked shows the look's, so no swatch is an empty box.
  const look = LOOKS[data.look] && LOOKS[data.look].tokens ? LOOKS[data.look] : LOOKS[NEW_LOOKS[0]];
  // Ground is the dark looks' color and Paper the light looks', so each comes from a look that has one.
  const dark = look.dark ? look : LOOKS.evening, light = look.dark ? LOOKS.morning : look;
  const own = { ground: [dark, dark.tokens.bg], accent: [look, look.tokens.acc], button: [look, look.tokens.act], paper: [light, light.tokens.bg] };
  const bad = BRAND_SLOTS.filter(s => draft[s.key] && !HEX.test(draft[s.key]));
  const save = async () => { setBusy(true); await onSave({ colours: draft }); setBusy(false); };
  return (
    <div style={card} data-testid="pp-colours" data-brand-field="colours">
      <div className="eyebrow" style={eyebrow}>Colors</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 10, marginTop: 12 }}>
        {BRAND_SLOTS.map(s => (
          <div key={s.key} data-swatch={s.key} style={{ minWidth: 0 }}>
            <div style={{ height: 60, borderRadius: 10, border: "1px solid " + T.bg3, background: HEX.test(draft[s.key] || "") ? draft[s.key] : own[s.key][1] }}/>
            <div style={{ fontSize: 13, fontWeight: 700, color: T.ink, marginTop: 6 }}>{s.label}</div>
            <div style={{ fontSize: 12.5, color: T.ink3, overflowWrap: "anywhere" }}>{HEX.test(draft[s.key] || "") ? draft[s.key].toUpperCase() : `${own[s.key][0].label}'s own`}</div>
          </div>
        ))}
      </div>
      <div style={{ fontSize: 13, color: T.ink3, margin: "10px 0 0" }}>Every page and email uses them.{isAdmin && <> <button type="button" data-testid="pp-colours-edit" aria-expanded={open} onClick={() => setOpen(v => !v)} style={textBtn}>{open ? "Done" : "Change them"}</button></>}</div>
      {open && <div style={{ fontSize: 12.5, color: T.ink3, margin: "12px 0", lineHeight: 1.45 }}>Each look uses them in its own places. Leave one empty and the look uses its own.</div>}
      {open && <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))", gap: 14 }}>
        {BRAND_SLOTS.map(s => {
          const v = draft[s.key] || "";
          return (
            <label key={s.key} style={{ display: "block" }} data-colour-slot={s.key}>
              <div style={{ fontSize: 13, fontWeight: 700, color: T.ink }}>{s.label}</div>
              <div style={{ fontSize: 12, color: T.ink3, margin: "2px 0 6px", lineHeight: 1.4 }}>{s.says}</div>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <input type="color" aria-label={`${s.label} color picker`} disabled={!isAdmin} value={HEX.test(v) ? v : LIGHT.white}
                  onChange={e => setDraft(d => ({ ...d, [s.key]: e.target.value.toUpperCase() }))}
                  style={{ width: 40, height: 36, padding: 0, border: "1px solid " + T.bg3, borderRadius: 8, background: T.white }}/>
                <input style={{ ...inp, fontFamily: "ui-monospace, Menlo, monospace" }} value={v} disabled={!isAdmin} placeholder="The look's own" aria-label={s.label}
                  onChange={e => setDraft(d => ({ ...d, [s.key]: e.target.value.trim() }))}/>
              </div>
            </label>
          );
        })}
      </div>}
      <div data-testid="pp-contrast" style={{ marginTop: 14, fontSize: 13.5, lineHeight: 1.5, color: T.ink }}>
        {bad.length > 0 && <div role="alert">{bad.map(s => s.label).join(" and ")} {bad.length === 1 ? "is" : "are"} not a color yet. Write it like #0D5C3A.</div>}
        {bad.length === 0 && live.allPass && <div data-contrast="pass">Every color reads clearly on every look (WCAG AA: 4.5 to 1 for words, 3 to 1 for the button).</div>}
        {bad.length === 0 && live.changes.map(c => <div key={c.slot} data-contrast="adjusted" style={{ borderLeft: "3px solid " + T.gold, paddingLeft: 10, marginTop: 6 }}>{c.sentence}</div>)}
      </div>
      {isAdmin && dirty && (
        <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
          <button type="button" style={{ ...primaryBtn, opacity: busy || bad.length ? 0.6 : 1 }} disabled={busy || bad.length > 0} title={bad.length ? "Write each color like #0D5C3A first" : busy ? "Saving" : undefined} onClick={save}>{busy ? "Saving…" : "Save colors"}</button>
          <button type="button" style={quietBtn} onClick={() => setDraft({ ...data.colours })}>Undo changes</button>
        </div>
      )}
    </div>
  );
}

function Words({ data, isAdmin, onSave, onNavigate }) {
  const [signer, setSigner] = useState(() => ({ ...data.signer }));
  const [line, setLine] = useState(data.fullGiftLine || "");
  const [busy, setBusy] = useState(false);
  const dirty = signer.name !== data.signer.name || signer.title !== data.signer.title || line !== (data.fullGiftLine || "");
  const save = async () => { setBusy(true); await onSave({ signer, fullGiftLine: line }); setBusy(false); };
  const lbl = { fontSize: 12, fontWeight: 700, color: T.ink3, margin: "10px 0 4px" };
  return (
    <div style={card} data-testid="pp-words">
      <div style={{ fontSize: 15, fontWeight: 700, color: T.ink }}>Words on every page</div>
      <div style={lbl}>Who signs</div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <input style={{ ...inp, flex: "1 1 180px" }} value={signer.name} disabled={!isAdmin} maxLength={120} aria-label="Signer's name" placeholder="Name"
          onChange={e => setSigner(s => ({ ...s, name: e.target.value }))}/>
        <input style={{ ...inp, flex: "1 1 180px" }} value={signer.title} disabled={!isAdmin} maxLength={120} aria-label="Signer's title" placeholder="Title"
          onChange={e => setSigner(s => ({ ...s, title: e.target.value }))}/>
      </div>
      <div style={lbl}>Replies go to</div>
      <div data-brand-field="reply" style={{ fontSize: 13.5, color: T.ink }}>
        {data.replyTo || "Not set yet"}{" "}
        <button type="button" style={{ ...linkBtn, fontSize: 12.5 }} onClick={() => onNavigate("settings", { section: "going-out" })}>Change in Settings</button>
      </div>
      <div style={lbl}>"100% goes to…"</div>
      <input style={inp} value={line} disabled={!isAdmin} maxLength={160} aria-label="Where every dollar goes" placeholder="Leave empty and pages don't say it"
        onChange={e => setLine(e.target.value)}/>
      <div style={{ fontSize: 12, color: T.ink3, marginTop: 4, lineHeight: 1.45 }}>Pages print this only in your words, and only when it is set.</div>
      <div style={lbl}>Tax line</div>
      <div data-testid="pp-tax" data-brand-field="tax" data-tax-ready={data.tax && data.tax.ready ? "yes" : "no"} style={{ fontSize: 13.5, color: T.ink, lineHeight: 1.5 }}>
        {data.tax && data.tax.ready ? `Pages say gifts are tax-deductible, with ${data.tax.line}.` : (data.tax && data.tax.missingSentence)}{" "}
        <button type="button" style={{ ...linkBtn, fontSize: 12.5 }} onClick={() => onNavigate("settings", { section: "receipts" })}>Open Tax receipts</button>
      </div>
      {isAdmin && dirty && (
        <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
          <button type="button" style={{ ...primaryBtn, opacity: busy ? 0.6 : 1 }} disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</button>
          <button type="button" style={quietBtn} onClick={() => { setSigner({ ...data.signer }); setLine(data.fullGiftLine || ""); }}>Undo changes</button>
        </div>
      )}
    </div>
  );
}

function Photos({ data, isReadOnly, reload }) {
  const [adding, setAdding] = useState(null);   // null, or { file } once she asks or drops one
  const [note, setNote] = useState("");
  const [over, setOver] = useState(false);
  const photos = data.photos || [], stock = data.stock || { photos: [] };
  const take = file => {
    if (!file || !/^image\//.test(file.type)) return setAdding({});
    const r = new FileReader();
    r.onload = () => setAdding({ file: { dataUrl: r.result, name: file.name } });
    r.readAsDataURL(file);
  };
  const tile = { width: "100%", aspectRatio: "4 / 3", objectFit: "cover", display: "block", borderRadius: 10, background: T.bg2 };
  return (
    <div style={card} data-testid="pp-photos">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
        <div className="eyebrow" style={eyebrow}>Photos &middot; {data.photoCount || 0}</div>
        {!isReadOnly && !adding && <button type="button" data-testid="pp-add-photos" style={quietBtn} onClick={() => setAdding({})}>+ Add photos</button>}
      </div>
      {adding && <AddPhotoForm key={adding.file ? adding.file.name : "new"} start={adding.file} onCancel={() => setAdding(null)} onAdded={r => { setAdding(null); setNote((r && r.sentence) || "Added to your library."); reload(); }}/>}
      {note && <div role="status" style={{ fontSize: 13, color: T.ink, marginBottom: 10 }}>{note}</div>}
      <div data-testid={photos.length ? undefined : "pp-no-photos"} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(138px, 1fr))", gap: 12 }}>
        {photos.map(p => (
          <figure key={p.id} data-photo={p.id} style={{ margin: 0 }}>
            <SafeImg src={p.url} alt={p.alt || p.title || ""} style={tile} fallback={<div style={tile}/>}/>
            <figcaption style={{ fontSize: 12, color: T.ink3, marginTop: 4 }}>{p.title || p.alt}{p.usedOn > 0 ? ` \u00b7 on ${p.usedOn} ${p.usedOn === 1 ? "page" : "pages"}` : ""}</figcaption>
          </figure>
        ))}
        {!photos.length && stock.photos.map(p => (
          <figure key={p.url} data-stock-photo style={{ margin: 0 }}>
            <SafeImg src={p.url} alt={p.alt} style={tile} fallback={<div style={tile}/>}/>
            <figcaption style={{ fontSize: 12, color: T.ink3, marginTop: 4 }}>Steward's, for now</figcaption>
          </figure>
        ))}
        {!isReadOnly && !adding && (
          <button type="button" data-testid="pp-drop" onClick={() => setAdding({})} onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
            onDrop={e => { e.preventDefault(); setOver(false); take(e.dataTransfer.files && e.dataTransfer.files[0]); }}
            style={{ ...tile, background: over ? T.bg2 : "none", border: "1.5px dashed " + T.bg3, color: T.ink3, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>Drop photos here</button>
        )}
      </div>
      <div style={{ fontSize: 13, color: T.ink3, marginTop: 14, lineHeight: 1.5 }}>Every new page and email starts with one of these. Until you add your own, Steward uses real photos picked for your kind of work{stock.kind ? ` (${stock.kind.toLowerCase()})` : ""}, never an empty box.</div>
    </div>
  );
}

export default function BrandPhotos({ data, setData, reload, orgName, isAdmin, isReadOnly, onNavigate }) {
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const canEdit = isAdmin && !isReadOnly;
  // Every save answers with the whole brand, so the screen is what was stored.
  const save = async (body, says) => {
    setErr(""); setMsg("");
    try { const r = await put("/public-pages/brand", body); setData(r); setMsg(says || "Saved. Every page and email wears it now."); }
    catch (e) { setErr(said(e, "That could not be saved.")); }
  };
  const col = { display: "flex", flexDirection: "column", gap: 16, minWidth: 0 };
  return (
    <div data-testid="pp-brand">
      <style>{`.pp-brand-cols{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:22px;align-items:start;}@media (max-width:980px){.pp-brand-cols{grid-template-columns:minmax(0,1fr);}}`}</style>
      {!canEdit && <div style={{ fontSize: 13, color: T.ink3, marginBottom: 12 }}>An admin changes the brand. You can see it here{isReadOnly ? "." : ", and add photos."}</div>}
      {(msg || err) && <div role={err ? "alert" : "status"} style={{ ...card, fontSize: 13.5, color: T.ink, marginBottom: 12 }}>{err || msg}</div>}
      <div className="pp-brand-cols">
        <div style={col}>
          <LogoAndName data={data} orgName={orgName} canEdit={canEdit} save={save}/>
          <Colours key={JSON.stringify(data.colours)} data={data} isAdmin={canEdit} onSave={save}/>
          <YourLook data={data} orgName={orgName} canEdit={canEdit} save={save}/>
        </div>
        <div style={col}>
          <Photos data={data} isReadOnly={isReadOnly} reload={reload}/>
          <Words key={JSON.stringify([data.signer, data.fullGiftLine])} data={data} isAdmin={canEdit} onSave={save} onNavigate={onNavigate}/>
        </div>
      </div>
    </div>
  );
}
