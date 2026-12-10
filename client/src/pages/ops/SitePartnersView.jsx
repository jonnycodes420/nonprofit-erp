// LANDING-6 item 6 · /ops → Site partners (super-admins only).
//
// The website's "In their words": one quote, who said it, and the partner logos that drift under
// it on Home and The Steward way. Paste the quote and its attribution, mark the closing words to
// set in gold, and upload each logo with its alt text: Steward turns it cream on upload and keeps
// the original. Empty everything and the section hides on every page. Nothing here is donor data,
// and none of it goes in the repo (the repo is public; customer names never go in it).
import { useCallback, useEffect, useState } from "react";
import { API, apiFetch } from "../../api";
import { countLabel } from "../../../../shared/countWords.js";

const INK = "#0F1A12", WHITE = "#FFFFFF", EMERALD = "#0D5C3A", BRASS = "#C9A84C";
const BOX = { background: WHITE, border: `1px solid ${INK}1f`, borderRadius: 12, padding: "16px 18px", marginBottom: 14 };
const INP = { border: `1px solid ${INK}33`, borderRadius: 8, padding: "8px 10px", fontSize: 14, fontFamily: "inherit", width: "100%", boxSizing: "border-box" };
const BTN = { background: EMERALD, color: WHITE, border: 0, borderRadius: 8, padding: "8px 16px", fontSize: 13, fontWeight: 700, cursor: "pointer" };
const SOFT = { background: "none", border: `1px solid ${INK}33`, borderRadius: 8, padding: "5px 10px", fontSize: 12, color: INK, cursor: "pointer" };
const LBL = { display: "block", fontSize: 12.5, fontWeight: 600, color: INK, margin: "10px 0 4px" };

const asDataUri = file => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(r.error); r.readAsDataURL(file); });

export default function SitePartnersView() {
  const [data, setData] = useState(null), [error, setError] = useState(null);
  const [q, setQ] = useState({ words: "", gold: "", who: "", figure: "" });
  const [msg, setMsg] = useState(""), [busy, setBusy] = useState(false);
  const [file, setFile] = useState(null), [alt, setAlt] = useState(""), [upMsg, setUpMsg] = useState("");
  const load = useCallback(() => apiFetch("/ops/site-partners").then(d => { setData(d); setQ(d.quote); setError(null); })
    .catch(e => setError(e && e.status === 404 ? "This page is for Steward's super-admins." : "Site partners could not be read. Try again in a minute.")), []);
  useEffect(() => { load(); }, [load]);

  const saveQuote = async words => {
    setBusy(true); setMsg("");
    try { await apiFetch("/ops/site-partners/quote", { method: "PUT", body: JSON.stringify(words) }); setMsg(words.words ? "Saved. The site shows it within a minute." : "Cleared. The quote is off the site."); await load(); }
    catch (e) { setMsg((e && e.message) || "That did not save. Nothing changed."); }
    finally { setBusy(false); }
  };
  const upload = async () => {
    if (!file) return;
    setBusy(true); setUpMsg("");
    try {
      await apiFetch("/ops/site-partners/logos", { method: "POST", body: JSON.stringify({ file: await asDataUri(file), name: file.name, alt }) });
      setFile(null); setAlt(""); setUpMsg("Uploaded, in cream. The site shows it within a minute.");
      const el = document.getElementById("sp-file"); if (el) el.value = "";
      await load();
    } catch (e) { setUpMsg((e && e.message) || "That logo did not upload. Nothing changed."); }
    finally { setBusy(false); }
  };
  const remove = async id => {
    setBusy(true);
    try { await apiFetch(`/ops/site-partners/logos/${encodeURIComponent(id)}`, { method: "DELETE" }); await load(); }
    catch (e) { setUpMsg((e && e.message) || "That logo was not removed."); }
    finally { setBusy(false); }
  };

  if (error) return <p role="alert" style={{ color: INK }}>{error}</p>;
  if (!data) return <p style={{ color: INK }}>Reading Site partners…</p>;
  const empty = !data.shown && !data.logos.length;
  const goldOk = !q.gold || q.words.trim().endsWith(q.gold.trim());

  return <div data-testid="site-partners" style={{ color: INK, maxWidth: 900 }}>
    <p style={{ margin: "0 0 14px", fontSize: 14 }}>
      {empty ? "The site shows no “In their words” section: there is no quote and no logo." : `On the site now, on Home and The Steward way: ${data.shown ? "the quote" : "no quote"} and ${countLabel(data.logos.length, "logo")}.`}
      {" "}Use made-up partners to test; real ones only with the partner's yes.</p>

    <section style={BOX} aria-label="The quote">
      <h3 style={{ margin: "0 0 4px", fontSize: 16 }}>The quote</h3>
      <label style={LBL} htmlFor="sp-words">Their words, exactly as they said them</label>
      <textarea id="sp-words" rows={3} value={q.words} onChange={e => setQ({ ...q, words: e.target.value })} style={{ ...INP, resize: "vertical" }} />
      <label style={LBL} htmlFor="sp-gold">The closing words to set in gold (optional; must be the quote's last words)</label>
      <input id="sp-gold" value={q.gold} onChange={e => setQ({ ...q, gold: e.target.value })} style={INP} />
      {!goldOk && <p role="status" style={{ fontSize: 12.5, color: INK, margin: "4px 0 0", borderLeft: `3px solid ${BRASS}`, paddingLeft: 8 }}>These are not the quote's last words, so nothing would be gold.</p>}
      <label style={LBL} htmlFor="sp-figure">A real figure in the quote to count up from 0, typed as it appears (optional, like $5,000)</label>
      <input id="sp-figure" value={q.figure} onChange={e => setQ({ ...q, figure: e.target.value })} style={INP} />
      {q.figure && !q.words.includes(q.figure.trim()) && <p role="status" style={{ fontSize: 12.5, color: INK, margin: "4px 0 0", borderLeft: `3px solid ${BRASS}`, paddingLeft: 8 }}>This is not in the quote word for word, so nothing would count.</p>}
      <label style={LBL} htmlFor="sp-who">Who said it</label>
      <input id="sp-who" value={q.who} onChange={e => setQ({ ...q, who: e.target.value })} placeholder="First name, organization" style={INP} />
      <div style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 12, flexWrap: "wrap" }}>
        <button style={{ ...BTN, opacity: busy ? 0.7 : 1 }} disabled={busy || !goldOk} title={!goldOk ? "The gold words must be the quote's last words" : undefined} onClick={() => saveQuote(q)} data-testid="sp-save">Save the quote</button>
        {data.shown && <button style={SOFT} disabled={busy} onClick={() => saveQuote({ words: "", gold: "", who: "", figure: "" })} data-testid="sp-clear">Take the quote off the site</button>}
        {msg && <span role="status" style={{ fontSize: 12.5 }}>{msg}</span>}
      </div>
      {data.shown && <p style={{ margin: "12px 0 0", fontSize: 13.5 }}>As shown: &ldquo;{data.shown.lead}<em style={{ color: "#8A6D1F" }}>{data.shown.gold}</em>&rdquo; {data.shown.who}</p>}
    </section>

    <section style={BOX} aria-label="Logos">
      <h3 style={{ margin: "0 0 4px", fontSize: 16 }}>Logos</h3>
      <p style={{ margin: "0 0 8px", fontSize: 13 }}>PNG, JPEG, WebP, GIF or SVG, up to 3 MB. A transparent or white background works best.</p>
      {data.logos.length > 0 && <div style={{ display: "grid", gap: 8, margin: "6px 0 14px" }}>
        {data.logos.map(l => <div key={l.id} style={{ display: "flex", alignItems: "center", gap: 14, border: `1px solid ${INK}14`, borderRadius: 10, padding: 8 }} data-sp-logo={l.id}>
          <span style={{ background: INK, borderRadius: 8, padding: "10px 16px", display: "grid", placeItems: "center", width: 200, height: 64 }}>
            <img src={API + l.src} alt={l.alt} style={{ maxHeight: 44, maxWidth: "100%" }} /></span>
          <span style={{ flex: 1, fontSize: 13.5 }}><b>{l.alt}</b><br /><span style={{ opacity: 0.7 }}>{l.originalName || "uploaded file"} · {l.width} × {l.height} cream</span></span>
          <button style={SOFT} disabled={busy} onClick={() => remove(l.id)}>Remove</button>
        </div>)}
      </div>}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr auto", gap: 10, alignItems: "end" }}>
        <div><label style={LBL} htmlFor="sp-file">Logo file</label><input id="sp-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml" onChange={e => setFile(e.target.files && e.target.files[0])} style={{ fontSize: 13 }} /></div>
        <div><label style={LBL} htmlFor="sp-alt">Alt text (the partner's name, as a screen reader says it)</label><input id="sp-alt" value={alt} onChange={e => setAlt(e.target.value)} style={INP} /></div>
        <button style={{ ...BTN, opacity: busy || !file || alt.trim().length < 3 ? 0.6 : 1 }} disabled={busy || !file || alt.trim().length < 3} title={!file ? "Choose a logo file first" : alt.trim().length < 3 ? "Write the alt text first" : undefined} onClick={upload} data-testid="sp-upload">Upload</button>
      </div>
      {upMsg && <p role="status" style={{ fontSize: 12.5, margin: "8px 0 0" }}>{upMsg}</p>}
    </section>
  </div>;
}
