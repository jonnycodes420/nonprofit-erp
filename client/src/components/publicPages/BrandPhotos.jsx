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
import { useState } from "react";
import { T } from "../shared";
import Uploader, { IMAGE_MAX_BYTES } from "../Uploader";
import { AddPhotoForm } from "../MediaPicker";
import { resolveAssetUrl } from "../../lib/assetUrl";
import { brandCheck, BRAND_SLOTS } from "../../../../shared/looks.js";
import { card, eyebrow, inp, linkBtn, primaryBtn, quietBtn, put, said, SERIF } from "./ppParts";

const HEX = /^#[0-9a-fA-F]{6}$/;
// Donor pages take no SVG (it can carry script) and no GIF.
const LOGO_ACCEPT = ["image/png", "image/jpeg", "image/webp"];

function Wordmark({ name, dark }) {
  return (
    <div style={{ height: 72, borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center", padding: "0 12px",
      background: dark ? T.ink : T.bg, color: dark ? T.white : T.ink, fontFamily: SERIF, fontSize: 20, fontWeight: 600, textAlign: "center" }}>{name || "Your name"}</div>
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
      <div style={{ background: dark ? T.ink : T.bg, borderRadius: 10, padding: 10, marginBottom: 8 }}>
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

function Colours({ data, isAdmin, onSave }) {
  const [draft, setDraft] = useState(() => ({ ...data.colours }));
  const [busy, setBusy] = useState(false);
  const live = brandCheck(Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, HEX.test(v || "") ? v : ""])));
  const dirty = BRAND_SLOTS.some(s => (draft[s.key] || "") !== (data.colours[s.key] || ""));
  const bad = BRAND_SLOTS.filter(s => draft[s.key] && !HEX.test(draft[s.key]));
  const save = async () => { setBusy(true); await onSave({ colours: draft }); setBusy(false); };
  return (
    <div style={card} data-testid="pp-colours" data-brand-field="colours">
      <div style={{ fontSize: 15, fontWeight: 700, color: T.ink }}>Your four colors</div>
      <div style={{ fontSize: 12.5, color: T.ink3, margin: "2px 0 12px", lineHeight: 1.45 }}>Each look uses them in its own places. Leave one empty and the look uses its own.</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 14 }}>
        {BRAND_SLOTS.map(s => {
          const v = draft[s.key] || "";
          return (
            <label key={s.key} style={{ display: "block" }} data-colour-slot={s.key}>
              <div style={{ fontSize: 13, fontWeight: 700, color: T.ink }}>{s.label}</div>
              <div style={{ fontSize: 12, color: T.ink3, margin: "2px 0 6px", lineHeight: 1.4 }}>{s.says}</div>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <input type="color" aria-label={`${s.label} color picker`} disabled={!isAdmin} value={HEX.test(v) ? v : T.white}
                  onChange={e => setDraft(d => ({ ...d, [s.key]: e.target.value.toUpperCase() }))}
                  style={{ width: 40, height: 36, padding: 0, border: "1px solid " + T.bg3, borderRadius: 8, background: T.white }}/>
                <input style={{ ...inp, fontFamily: "ui-monospace, Menlo, monospace" }} value={v} disabled={!isAdmin} placeholder="The look's own" aria-label={s.label}
                  onChange={e => setDraft(d => ({ ...d, [s.key]: e.target.value.trim() }))}/>
              </div>
            </label>
          );
        })}
      </div>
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
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState("");
  const photos = data.photos || [];
  return (
    <div style={card} data-testid="pp-photos">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
        <div style={{ fontSize: 15, fontWeight: 700, color: T.ink }}>Photos <span style={{ color: T.ink3, fontWeight: 600 }}>{data.photoCount || 0}</span></div>
        {!isReadOnly && !adding && <button type="button" style={quietBtn} onClick={() => setAdding(true)}>Upload a photo</button>}
      </div>
      <div style={{ fontSize: 12.5, color: T.ink3, margin: "2px 0 12px", lineHeight: 1.45 }}>Your own photos, for every page and email. A new page starts with these; with none here, it starts with a stock photo until you add yours.</div>
      {adding && <AddPhotoForm onCancel={() => setAdding(false)} onAdded={r => { setAdding(false); setNote((r && r.sentence) || "Added to your library."); reload(); }}/>}
      {note && <div role="status" style={{ fontSize: 13, color: T.ink, marginBottom: 10 }}>{note}</div>}
      {photos.length === 0
        ? <div data-testid="pp-no-photos" style={{ height: 120, borderRadius: 10, background: `linear-gradient(135deg, ${T.bg}, ${T.bg2})`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 13, color: T.ink3, textAlign: "center", padding: 12 }}>
            No photos yet. New pages start with a stock photo until you add yours.
          </div>
        : <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 10 }}>
            {photos.map(p => (
              <figure key={p.id} data-photo={p.id} style={{ margin: 0 }}>
                <SafeImg src={p.url} alt={p.alt || p.title || ""} style={{ width: "100%", height: 110, objectFit: "cover", display: "block", borderRadius: 8, background: T.bg2 }}
                  fallback={<div style={{ height: 110, borderRadius: 8, background: T.bg2 }}/>}/>
                <figcaption style={{ fontSize: 12, color: T.ink3, marginTop: 4 }}>
                  {p.title || p.alt}{p.usedOn > 0 ? ` · on ${p.usedOn} ${p.usedOn === 1 ? "page" : "pages"}` : ""}
                </figcaption>
              </figure>
            ))}
          </div>}
    </div>
  );
}

export default function BrandPhotos({ data, setData, reload, orgName, isAdmin, isReadOnly, onNavigate }) {
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const canEdit = isAdmin && !isReadOnly;
  // Every save answers with the whole brand, so the screen is what was stored.
  const save = async body => {
    setErr(""); setMsg("");
    try { const r = await put("/public-pages/brand", body); setData(r); setMsg("Saved. Every public page wears it now."); }
    catch (e) { setErr(said(e, "That could not be saved.")); }
  };
  return (
    <div data-testid="pp-brand" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {!canEdit && <div style={{ fontSize: 13, color: T.ink3 }}>An admin changes the brand. You can see it here.</div>}
      {(msg || err) && <div role={err ? "alert" : "status"} style={{ ...card, fontSize: 13.5, color: T.ink }}>{err || msg}</div>}
      <div style={card} data-brand-field="logo">
        <div style={eyebrow}>Your logo</div>
        <div style={{ display: "flex", gap: 18, flexWrap: "wrap", marginTop: 8 }}>
          <LogoSlot title="Main version" says="On light pages and in emails." value={data.logo} orgName={orgName} isAdmin={canEdit} onSave={v => save({ logo: v })}/>
          <LogoSlot title="Light version" says="On the dark looks, Evening and Bold. Without one, they show your name." value={data.logoLight} dark orgName={orgName} isAdmin={canEdit} onSave={v => save({ logoLight: v })}/>
        </div>
      </div>
      <Colours key={JSON.stringify(data.colours)} data={data} isAdmin={canEdit} onSave={save}/>
      <Words key={JSON.stringify([data.signer, data.fullGiftLine])} data={data} isAdmin={canEdit} onSave={save} onNavigate={onNavigate}/>
      <Photos data={data} isReadOnly={isReadOnly} reload={reload}/>
    </div>
  );
}
